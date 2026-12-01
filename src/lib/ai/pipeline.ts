import { ANALYSIS_LIMITS, PROMPT_VERSION, RESULT_SCHEMA_VERSION } from "@/lib/config/analysis";
import { PRICING_VERSION } from "@/lib/config/pricing";
import { SCORING, SCORING_VERSION } from "@/lib/config/scoring";
import type { AnalysisJobStage } from "@/lib/analysis/status";
import { estimateTokens, planBatches, segmentsOfBatch, type BatchPlan } from "./batching";
import {
  buildMissingInformation,
  buildSummary,
  consolidateFacts,
  detectRuleContradictions,
  mergeContradictions,
  type SummaryEntry,
} from "./consolidate";
import { addUsage, estimateCost, ZERO_USAGE, type TokenUsage } from "./cost";
import type { LlmClient, LlmRequest } from "./llm";
import {
  buildConsolidationUser,
  buildEvaluationUser,
  buildExtractionUser,
  buildSynthesisUser,
  CONSOLIDATION_SYSTEM,
  EVALUATION_SYSTEM,
  EXTRACTION_SYSTEM,
  SYNTHESIS_SYSTEM,
} from "./prompts";
import {
  NO_MODEL_METRICS,
  type FinalizePayload,
  type JobRow,
  type StepMetrics,
  type StepRecord,
} from "./queue";
import { buildResult, type AnalysisResult } from "./result";
import { AnalysisBudgetError, ModelChangedError } from "./retry";
import {
  ConsolidationOutput,
  EvaluationOutput,
  ExtractionOutput,
  SynthesisOutput,
  type ConsolidationOutput as Consolidation,
  type EvaluationOutput as Evaluation,
  type ExtractionOutput as Extraction,
  type SynthesisOutput as Synthesis,
} from "./schemas";
import { computeScore } from "./scoring";
import {
  isVerified,
  type CitationStats,
  type Contradiction,
  type CriteriaSnapshot,
  type Fact,
  type MissingInformation,
  type ScoreOutcome,
  type Segment,
} from "./types";

/**
 * Pipeline d'analyse, découpé en étapes rejouables.
 *
 * Chaque étape lit les résultats des étapes précédentes (points de reprise) et produit le
 * sien. Une étape réussie n'est jamais refaite : après un arrêt, le traitement reprend à la
 * première étape manquante. Seules quatre étapes appellent le modèle ; les autres sont du code.
 */

export type AnalysisContext = {
  analysisId: string;
  locatorType: "page" | "section";
  segments: Segment[];
  criteria: CriteriaSnapshot | null;
};

export interface AnalysisDataSource {
  loadContext(analysisId: string): Promise<AnalysisContext | null>;
}

export type PipelineDeps = {
  llm: LlmClient;
  /** Date du jour (UTC), figée à l'étape de score pour un résultat reproductible. */
  now: () => Date;
};

export type StepPlan = {
  key: string;
  /** Étape affichée à l'utilisateur pendant l'exécution. */
  stage: AnalysisJobStage;
  /** Étape affichée une fois celle-ci terminée. */
  nextStage: AnalysisJobStage;
  usesModel: boolean;
};

type PrepareOutput = { plan: BatchPlan; segment_count: number; model: string; simulated: boolean };
type ExtractOutput = { output: Extraction };
type VerifyOutput = {
  facts: Fact[];
  citations: CitationStats;
  merged: number;
  summary: SummaryEntry[];
};
type ConsolidateOutput = {
  contradictions: Contradiction[];
  missing_information: MissingInformation[];
  discarded: number;
};
type EvaluateOutput = { evaluation: Evaluation };
type ScoreOutput = { outcome: ScoreOutcome; today: string };
type SynthesizeOutput = { synthesis: Synthesis };

export type StepState = ReadonlyMap<string, StepRecord>;

const output = <T>(state: StepState, key: string): T => {
  const record = state.get(key);
  if (!record) throw new Error(`point de reprise manquant : ${key}`);
  return record.output as T;
};

/** Première étape non encore réalisée, ou `null` s'il ne reste qu'à clôturer. */
export function nextStep(state: StepState): StepPlan | null {
  if (!state.has("prepare")) {
    return { key: "prepare", stage: "prepare", nextStage: "extract_facts", usesModel: false };
  }
  const { plan } = output<PrepareOutput>(state, "prepare");
  for (const batch of plan.batches) {
    const key = `extract:${batch.index}`;
    if (!state.has(key)) {
      const last = batch.index === plan.batches.length;
      return {
        key,
        stage: "extract_facts",
        nextStage: last ? "verify_citations" : "extract_facts",
        usesModel: true,
      };
    }
  }
  if (!state.has("verify"))
    return { key: "verify", stage: "verify_citations", nextStage: "consolidate", usesModel: false };
  if (!state.has("consolidate"))
    return { key: "consolidate", stage: "consolidate", nextStage: "evaluate", usesModel: true };
  if (!state.has("evaluate"))
    return { key: "evaluate", stage: "evaluate", nextStage: "score", usesModel: true };
  if (!state.has("score"))
    return { key: "score", stage: "score", nextStage: "synthesize", usesModel: false };
  if (!state.has("synthesize"))
    return { key: "synthesize", stage: "synthesize", nextStage: "finalize", usesModel: true };
  return null;
}

/** Consommation déjà engagée par le job : étapes réussies et tentatives échouées. */
export function spentSoFar(
  state: StepState,
  job: Pick<JobRow, "failed_api_calls" | "failed_input_tokens">,
) {
  let calls = job.failed_api_calls;
  let inputTokens = job.failed_input_tokens;
  for (const record of state.values()) {
    calls += record.metrics.api_calls;
    inputTokens += record.metrics.input_tokens;
  }
  return { calls, inputTokens };
}

async function callModel<T>(
  deps: PipelineDeps,
  request: Omit<LlmRequest<T>, "signal">,
  spent: { calls: number; inputTokens: number },
  signal: AbortSignal,
): Promise<{ data: T; metrics: StepMetrics }> {
  if (spent.calls >= ANALYSIS_LIMITS.maxCallsPerAnalysis) throw new AnalysisBudgetError("calls");

  // Comptage exact par l'API quand il est disponible, estimation prudente sinon.
  const counted =
    (await deps.llm.countTokens({ system: request.system, user: request.user })) ??
    estimateTokens(`${request.system}\n${request.user}`);
  if (counted > ANALYSIS_LIMITS.maxCallInputTokens)
    throw new AnalysisBudgetError("call_input_tokens");
  if (spent.inputTokens + counted > ANALYSIS_LIMITS.maxTotalInputTokens)
    throw new AnalysisBudgetError("input_tokens");

  const response = await deps.llm.generate({ ...request, signal });
  return {
    data: response.data,
    metrics: {
      model_name: response.model,
      api_calls: 1,
      input_tokens: response.usage.inputTokens,
      output_tokens: response.usage.outputTokens,
      cache_read_input_tokens: response.usage.cacheReadInputTokens,
      cache_creation_input_tokens: response.usage.cacheCreationInputTokens,
      duration_ms: response.durationMs,
    },
  };
}

export async function executeStep(
  deps: PipelineDeps,
  context: AnalysisContext,
  step: StepPlan,
  state: StepState,
  job: Pick<JobRow, "failed_api_calls" | "failed_input_tokens">,
  signal: AbortSignal,
): Promise<{ output: object; metrics: StepMetrics }> {
  const startedAt = Date.now();
  const done = (result: object) => ({
    output: result,
    metrics: NO_MODEL_METRICS(Date.now() - startedAt),
  });
  const spent = spentSoFar(state, job);

  if (step.key === "prepare") {
    // Refus explicite d'un document hors limites, avant tout appel payant.
    const plan = planBatches(context.segments);
    await deps.llm.verifyModel();
    return done({
      plan,
      segment_count: context.segments.length,
      model: deps.llm.modelName,
      simulated: deps.llm.simulated,
    } satisfies PrepareOutput);
  }

  // Reprise après interruption : toutes les étapes d'une analyse utilisent le même modèle.
  const prepared = output<PrepareOutput>(state, "prepare");
  if (prepared.model !== deps.llm.modelName || prepared.simulated !== deps.llm.simulated) {
    throw new ModelChangedError(prepared.model, deps.llm.modelName);
  }

  if (step.key.startsWith("extract:")) {
    const { plan } = prepared;
    const batch = plan.batches.find((item) => `extract:${item.index}` === step.key);
    if (!batch) throw new Error(`lot inconnu : ${step.key}`);
    const segments = segmentsOfBatch(context.segments, batch);
    const { data, metrics } = await callModel(
      deps,
      {
        step: "extract",
        system: EXTRACTION_SYSTEM,
        user: buildExtractionUser(segments, context.locatorType, context.segments.length),
        schema: ExtractionOutput,
        maxOutputTokens: ANALYSIS_LIMITS.maxOutputTokens.extract,
        simulationContext: { segments, criteria: context.criteria },
      },
      spent,
      signal,
    );
    return { output: { output: data } satisfies ExtractOutput, metrics };
  }

  if (step.key === "verify") {
    const { plan } = output<PrepareOutput>(state, "prepare");
    const outputs = plan.batches.map(
      (batch) => output<ExtractOutput>(state, `extract:${batch.index}`).output,
    );
    const { facts, citations, merged } = consolidateFacts(outputs, context.segments);
    return done({ facts, citations, merged, summary: buildSummary(facts) } satisfies VerifyOutput);
  }

  const verified = output<VerifyOutput>(state, "verify");
  // Les étapes de raisonnement ne voient que les faits vérifiés, jamais le document.
  const reasoningFacts = verified.facts.filter(isVerified);
  if (reasoningFacts.length > ANALYSIS_LIMITS.maxFactsForReasoning)
    throw new AnalysisBudgetError("call_input_tokens");

  if (step.key === "consolidate") {
    const { data, metrics } = await callModel(
      deps,
      {
        step: "consolidate",
        system: CONSOLIDATION_SYSTEM,
        user: buildConsolidationUser(verified.facts, verified.summary),
        schema: ConsolidationOutput,
        maxOutputTokens: ANALYSIS_LIMITS.maxOutputTokens.consolidate,
        simulationContext: { facts: verified.facts, summary: verified.summary },
      },
      spent,
      signal,
    );
    const model: Consolidation = data;
    const { contradictions, discarded } = mergeContradictions(
      verified.facts,
      model.contradictions,
      detectRuleContradictions(verified.facts),
    );
    return {
      output: {
        contradictions,
        missing_information: buildMissingInformation(
          verified.summary,
          model.missing_information,
          SCORING.verdict.criticalFields,
        ),
        discarded,
      } satisfies ConsolidateOutput,
      metrics,
    };
  }

  if (step.key === "evaluate") {
    const { data, metrics } = await callModel(
      deps,
      {
        step: "evaluate",
        system: EVALUATION_SYSTEM,
        user: buildEvaluationUser(verified.facts, context.criteria),
        schema: EvaluationOutput,
        maxOutputTokens: ANALYSIS_LIMITS.maxOutputTokens.evaluate,
        simulationContext: { facts: verified.facts, criteria: context.criteria },
      },
      spent,
      signal,
    );
    return { output: { evaluation: data } satisfies EvaluateOutput, metrics };
  }

  const consolidated = output<ConsolidateOutput>(state, "consolidate");

  if (step.key === "score") {
    const today = deps.now().toISOString().slice(0, 10);
    const outcome = computeScore({
      facts: verified.facts,
      summary: verified.summary,
      contradictions: consolidated.contradictions,
      missingInformation: consolidated.missing_information,
      criteria: context.criteria,
      evaluation: output<EvaluateOutput>(state, "evaluate").evaluation,
      citations: verified.citations,
      today,
    });
    return done({ outcome, today } satisfies ScoreOutput);
  }

  if (step.key === "synthesize") {
    const { outcome } = output<ScoreOutput>(state, "score");
    const { data, metrics } = await callModel(
      deps,
      {
        step: "synthesize",
        system: SYNTHESIS_SYSTEM,
        user: buildSynthesisUser({
          facts: verified.facts,
          contradictions: consolidated.contradictions,
          missingInformation: consolidated.missing_information,
          outcome,
        }),
        schema: SynthesisOutput,
        maxOutputTokens: ANALYSIS_LIMITS.maxOutputTokens.synthesize,
        simulationContext: {
          facts: verified.facts,
          contradictions: consolidated.contradictions,
          missingInformation: consolidated.missing_information,
          outcome,
        },
      },
      spent,
      signal,
    );
    return { output: { synthesis: data } satisfies SynthesizeOutput, metrics };
  }

  throw new Error(`étape inconnue : ${step.key}`);
}

export type AnalysisMetrics = {
  model: string;
  simulated: boolean;
  api_calls: number;
  usage: TokenUsage;
  /** Tokens consommés par des tentatives échouées, inclus dans `usage`. */
  failed_attempts: { api_calls: number; input_tokens: number; output_tokens: number };
  retries: number;
  batches: number;
  strategy: "single_call" | "batched";
  segments: number;
  duration_ms: { total: number; by_step: Record<string, number>; wall_clock: number | null };
  estimated_cost_usd: number | null;
  cost_unknown_reason: string | null;
  pricing_version: string;
  versions: { schema: string; prompt: string; scoring: string };
};

/** Assemble le résultat final et les métriques à partir des points de reprise. */
export function buildFinalization(
  context: AnalysisContext,
  state: StepState,
  job: JobRow,
  now: Date,
): { payload: FinalizePayload; result: AnalysisResult; metrics: AnalysisMetrics } {
  const prepare = output<PrepareOutput>(state, "prepare");
  const verified = output<VerifyOutput>(state, "verify");
  const consolidated = output<ConsolidateOutput>(state, "consolidate");
  const { evaluation } = output<EvaluateOutput>(state, "evaluate");
  const { outcome } = output<ScoreOutput>(state, "score");
  const { synthesis } = output<SynthesizeOutput>(state, "synthesize");

  const result = buildResult({
    locatorType: context.locatorType,
    simulated: prepare.simulated,
    facts: verified.facts,
    citations: verified.citations,
    merged: verified.merged,
    summary: verified.summary,
    contradictions: consolidated.contradictions,
    missingInformation: consolidated.missing_information,
    discardedContradictions: consolidated.discarded,
    criteria: context.criteria,
    evaluation,
    outcome,
    synthesis,
    segments: prepare.segment_count,
    batches: prepare.plan.batches.length,
    strategy: prepare.plan.strategy,
  });

  let usage: TokenUsage = {
    ...ZERO_USAGE,
    inputTokens: job.failed_input_tokens,
    outputTokens: job.failed_output_tokens,
  };
  let calls = job.failed_api_calls;
  let total = 0;
  const byStep: Record<string, number> = {};
  for (const record of state.values()) {
    usage = addUsage(usage, {
      inputTokens: record.metrics.input_tokens,
      outputTokens: record.metrics.output_tokens,
      cacheReadInputTokens: record.metrics.cache_read_input_tokens,
      cacheCreationInputTokens: record.metrics.cache_creation_input_tokens,
    });
    calls += record.metrics.api_calls;
    total += record.metrics.duration_ms;
    byStep[record.key] = record.metrics.duration_ms;
  }
  const cost = estimateCost(prepare.model, usage);
  // Jamais négatif, même si l'horloge du serveur et celle de la base sont légèrement décalées.
  const wallClock = job.started_at
    ? Math.max(0, now.getTime() - new Date(job.started_at).getTime())
    : null;

  const metrics: AnalysisMetrics = {
    model: prepare.model,
    simulated: prepare.simulated,
    api_calls: calls,
    usage,
    failed_attempts: {
      api_calls: job.failed_api_calls,
      input_tokens: job.failed_input_tokens,
      output_tokens: job.failed_output_tokens,
    },
    retries: job.retry_count,
    batches: prepare.plan.batches.length,
    strategy: prepare.plan.strategy,
    segments: prepare.segment_count,
    duration_ms: { total, by_step: byStep, wall_clock: wallClock },
    estimated_cost_usd: cost.usd,
    cost_unknown_reason: cost.unknownReason,
    pricing_version: PRICING_VERSION,
    versions: { schema: RESULT_SCHEMA_VERSION, prompt: PROMPT_VERSION, scoring: SCORING_VERSION },
  };

  const payload: FinalizePayload = {
    result,
    scoreBreakdown: {
      scoring_version: SCORING_VERSION,
      weights: SCORING.weights,
      dimensions: outcome.dimensions,
    },
    citationStats: verified.citations,
    metrics,
    verdict: outcome.verdict,
    score: outcome.score ?? 0,
    confidence: outcome.confidence,
    coverage: outcome.coverage,
    versions: {
      schema: RESULT_SCHEMA_VERSION,
      prompt: PROMPT_VERSION,
      scoring: SCORING_VERSION,
      model: prepare.model,
    },
    usage: {
      processing_strategy: prepare.plan.strategy,
      call_count: calls,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_input_tokens: usage.cacheReadInputTokens,
      cache_creation_input_tokens: usage.cacheCreationInputTokens,
      duration_ms: wallClock ?? total,
      page_count: Math.max(1, prepare.segment_count),
      estimated_cost_usd: cost.usd,
      pricing_version: PRICING_VERSION,
      retry_count: job.retry_count,
      batch_count: prepare.plan.batches.length,
    },
  };
  return { payload, result, metrics };
}
