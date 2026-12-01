import { z } from "zod";
import { RESULT_SCHEMA_VERSION } from "@/lib/config/analysis";
import type { CriterionKey } from "@/lib/config/scoring";
import type { SummaryEntry } from "./consolidate";
import type { EvaluationOutput, SynthesisOutput } from "./schemas";
import {
  isVerified,
  type Blocker,
  type CitationStats,
  type Contradiction,
  type CriteriaSnapshot,
  type DimensionResult,
  type Fact,
  type MissingInformation,
  type ScoreOutcome,
  type VerdictReason,
  type VerdictValue,
} from "./types";
import { providedCriteria } from "./scoring";
import type { ConfidenceValue } from "./schemas";

/** Résultat complet d'une analyse, tel qu'il est enregistré (`analysis_results.structured_result`). */
export type AnalysisResult = {
  schema_version: string;
  locator_type: "page" | "section";
  /** Vrai si le résultat provient du client simulé de développement, et non d'un modèle. */
  simulated: boolean;
  headline: string;
  verdict: {
    value: VerdictValue;
    score: number | null;
    coverage: number;
    confidence: ConfidenceValue;
    provisional: boolean;
    reasons: VerdictReason[];
    /** Explication rédigée par le modèle ; elle ne peut pas modifier le verdict calculé. */
    explanation: string;
  };
  summary: SummaryEntry[];
  facts: Fact[];
  contradictions: Contradiction[];
  missing_information: MissingInformation[];
  company: { criteria_provided: boolean; criteria: CriteriaSnapshot | null };
  evaluation: {
    dimensions: DimensionResult[];
    blockers: Blocker[];
    strengths: {
      title: string;
      explanation: string;
      fact_ids: string[];
      criteria_used: CriterionKey[];
    }[];
  };
  questions: SynthesisOutput["questions"];
  response_plan: SynthesisOutput["response_plan"];
  stats: {
    citations: CitationStats;
    facts_total: number;
    facts_unverified: number;
    merged_duplicates: number;
    /** Références à des faits inexistants ou non vérifiés, écartées des sorties du modèle. */
    discarded_references: number;
    segments: number;
    batches: number;
    strategy: "single_call" | "batched";
  };
};

export const CriteriaSnapshotSchema = z.object({
  expertise: z.array(z.string()).default([]),
  certifications: z.array(z.string()).default([]),
  technologies: z.array(z.string()).default([]),
  excluded_sectors: z.array(z.string()).default([]),
  geographic_scope: z.string().nullable().default(null),
  minimum_budget: z.number().nullable().default(null),
  maximum_budget: z.number().nullable().default(null),
  budget_currency: z.string().nullable().default(null),
  capacity_notes: z.string().nullable().default(null),
  minimum_lead_time_days: z.number().nullable().default(null),
});

/** Lit un instantané de critères stocké en base ; `null` s'il est absent ou illisible. */
export function parseCriteriaSnapshot(value: unknown): CriteriaSnapshot | null {
  if (value === null || value === undefined) return null;
  const parsed = CriteriaSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Contrôle minimal d'un résultat relu depuis la base avant affichage. */
export function parseAnalysisResult(value: unknown): AnalysisResult | null {
  if (typeof value !== "object" || value === null) return null;
  const result = value as Partial<AnalysisResult>;
  if (result.schema_version !== RESULT_SCHEMA_VERSION) return null;
  if (!result.verdict || !Array.isArray(result.facts) || !Array.isArray(result.summary))
    return null;
  return result as AnalysisResult;
}

export type ResultInput = {
  locatorType: "page" | "section";
  simulated: boolean;
  facts: Fact[];
  citations: CitationStats;
  merged: number;
  summary: SummaryEntry[];
  contradictions: Contradiction[];
  missingInformation: MissingInformation[];
  discardedContradictions: number;
  criteria: CriteriaSnapshot | null;
  evaluation: EvaluationOutput;
  outcome: ScoreOutcome;
  synthesis: SynthesisOutput;
  segments: number;
  batches: number;
  strategy: "single_call" | "batched";
};

/**
 * Assemble le résultat final. Toute référence du modèle à un fait inexistant ou non vérifié
 * est écartée et comptée : aucune n'est remplacée par une valeur inventée.
 */
export function buildResult(input: ResultInput): AnalysisResult {
  const verifiedIds = new Set(input.facts.filter(isVerified).map((fact) => fact.id));
  const requirementIds = new Set(
    input.facts.filter((fact) => fact.type === "requirement").map((fact) => fact.id),
  );
  const provided = providedCriteria(input.criteria);
  let discarded = input.discardedContradictions;

  const keepVerified = (ids: readonly string[]) => {
    const kept = ids.filter((id) => verifiedIds.has(id));
    discarded += ids.length - kept.length;
    return kept;
  };

  const strengths = input.evaluation.strengths
    .map((strength) => ({
      title: strength.title,
      explanation: strength.explanation,
      fact_ids: keepVerified(strength.fact_ids),
      criteria_used: strength.criteria_used.filter((key) => provided.has(key)),
    }))
    // Un point positif doit reposer sur un fait vérifié ET sur un critère réellement saisi.
    .filter((strength) => strength.fact_ids.length > 0 && strength.criteria_used.length > 0);

  const questions = input.synthesis.questions.map((question) => ({
    ...question,
    fact_ids: keepVerified(question.fact_ids),
  }));

  const responsePlan = input.synthesis.response_plan.map((section) => {
    const kept = section.requirement_ids.filter(
      (id) => requirementIds.has(id) && verifiedIds.has(id),
    );
    discarded += section.requirement_ids.length - kept.length;
    return { ...section, requirement_ids: kept };
  });

  return {
    schema_version: RESULT_SCHEMA_VERSION,
    locator_type: input.locatorType,
    simulated: input.simulated,
    headline: input.synthesis.headline,
    verdict: {
      value: input.outcome.verdict,
      score: input.outcome.score,
      coverage: input.outcome.coverage,
      confidence: input.outcome.confidence,
      provisional: input.outcome.provisional,
      reasons: input.outcome.reasons,
      explanation: input.synthesis.verdict_explanation,
    },
    summary: input.summary,
    facts: input.facts,
    contradictions: input.contradictions,
    missing_information: input.missingInformation,
    company: { criteria_provided: provided.size > 0, criteria: input.criteria },
    evaluation: {
      dimensions: input.outcome.dimensions,
      blockers: input.outcome.blockers,
      strengths,
    },
    questions,
    response_plan: responsePlan,
    stats: {
      citations: input.citations,
      facts_total: input.facts.length,
      facts_unverified: input.facts.filter((fact) => fact.basis === "document" && !isVerified(fact))
        .length,
      merged_duplicates: input.merged,
      discarded_references: discarded,
      segments: input.segments,
      batches: input.batches,
      strategy: input.strategy,
    },
  };
}
