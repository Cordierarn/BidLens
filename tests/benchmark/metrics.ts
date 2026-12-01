import type { AnalysisMetrics } from "@/lib/ai/pipeline";
import type { AnalysisResult } from "@/lib/ai/result";
import { isVerified, type Fact } from "@/lib/ai/types";
import type { Dossier } from "./dataset";

/**
 * Mesures du jeu d'évaluation. Fonctions pures : elles comparent un résultat enregistré à la
 * vérité terrain d'un dossier.
 *
 * Limites assumées :
 *  - la « précision des faits » est mesurée par la part des faits documentaires dont l'extrait
 *    est retrouvé dans le document. Un fait cité fidèlement mais mal interprété n'est pas
 *    détecté : cela relève d'une relecture humaine ;
 *  - le rappel ne porte que sur les exigences obligatoires listées dans la vérité terrain.
 */

/** Comparaison insensible à la casse, aux accents, à la typographie et aux espaces. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[\s ]+/g, " ")
    .toLowerCase()
    .trim();
}

const factText = (fact: Fact) =>
  fold(
    [
      fact.title,
      fact.description,
      ...fact.sources.map((source) => source.quote),
      ...Object.values(fact.attributes).filter(
        (value): value is string => typeof value === "string",
      ),
    ].join(" "),
  );

const containsAll = (haystack: string, keywords: readonly string[]) =>
  keywords.every((keyword) => haystack.includes(fold(keyword)));

const nearPage = (fact: Fact, page: number) =>
  fact.sources.some((source) => Math.abs((source.matched_locator ?? source.locator) - page) <= 1);

export type DossierScore = {
  dossier: Dossier["id"];
  verdict: { expected: string; actual: string; match: boolean };
  score: number | null;
  coverage: number;
  facts: { documentary: number; verified: number; unverified: number; inferred: number };
  /** Part des faits documentaires dont l'extrait est retrouvé (voir limites ci-dessus). */
  factPrecision: number;
  /** Part des faits documentaires dont l'extrait est introuvable, plus les chaînes interdites. */
  hallucinationRate: number;
  citations: { produced: number; verified: number; rate: number };
  mandatory: {
    expected: number;
    found: number;
    /** Retrouvées ET classées obligatoires. */
    foundAsMandatory: number;
    recall: number;
    missed: string[];
  };
  dates: { expected: number; found: number; missed: string[] };
  blockers: { expected: string[]; confirmed: string[]; match: boolean };
  contradictions: { expected: number; found: number; missed: string[]; unexpectedCritical: number };
  summary: {
    /** Champs absents du document restés « non trouvés » (aucune invention). */
    missingRespected: number;
    missingExpected: number;
    invented: string[];
    presentFound: number;
    presentExpected: number;
    presentMissed: string[];
  };
  forbidden: string[];
};

export function scoreDossier(dossier: Dossier, result: AnalysisResult): DossierScore {
  const { truth } = dossier;
  const documentary = result.facts.filter((fact) => fact.basis === "document");
  const verified = documentary.filter(isVerified);
  const requirements = verified.filter((fact) => fact.type === "requirement");
  const dates = verified.filter((fact) => fact.type === "date");
  const serialized = fold(JSON.stringify(result));
  // Recherche d'inventions : uniquement dans ce qui est présenté comme issu du document (les
  // critères de l'entreprise, eux, peuvent légitimement apparaître dans l'évaluation).
  const extracted = fold(
    JSON.stringify([result.facts, result.summary, result.headline, result.contradictions]),
  );
  const obligations = fold(
    result.facts
      .filter((fact) => ["requirement", "deliverable", "document"].includes(fact.type))
      .map((fact) => `${fact.title} ${fact.description}`)
      .join(" | "),
  );

  const missed: string[] = [];
  let found = 0;
  let foundAsMandatory = 0;
  for (const expected of truth.mandatoryRequirements) {
    const matches = requirements.filter(
      (fact) => containsAll(factText(fact), expected.keywords) && nearPage(fact, expected.page),
    );
    if (matches.length === 0) missed.push(expected.key);
    else {
      found += 1;
      if (matches.some((fact) => fact.attributes.obligation === "mandatory")) foundAsMandatory += 1;
    }
  }

  const missedDates = truth.dates
    .filter(
      (expected) =>
        !dates.some(
          (fact) =>
            fact.attributes.normalized_value === expected.value && nearPage(fact, expected.page),
        ),
    )
    .map((expected) => `${expected.kind}:${expected.value}`);

  const byId = new Map(result.facts.map((fact) => [fact.id, fact]));
  const contradictionTexts = result.contradictions.map((item) =>
    fold(
      [
        item.nature,
        item.explanation,
        ...item.fact_ids.map((id) => {
          const fact = byId.get(id);
          return fact ? factText(fact) : "";
        }),
      ].join(" "),
    ),
  );
  const missedContradictions = truth.contradictions
    .filter((expected) => !contradictionTexts.some((text) => containsAll(text, expected.keywords)))
    .map((expected) => expected.key);
  const matchedCritical = result.contradictions.filter(
    (item, index) =>
      item.critical &&
      truth.contradictions.some((expected) =>
        containsAll(contradictionTexts[index]!, expected.keywords),
      ),
  ).length;
  const unexpectedCritical =
    result.contradictions.filter((item) => item.critical).length - matchedCritical;

  const confirmed = [
    ...new Set(
      result.evaluation.blockers
        .filter((blocker) => blocker.status === "confirmed")
        .map((blocker) => blocker.type),
    ),
  ].sort();
  const expectedBlockers = [...truth.confirmedBlockers].sort();

  const status = new Map(result.summary.map((entry) => [entry.field, entry.status]));
  const invented = truth.missingSummaryFields.filter((field) => status.get(field) === "found");
  const presentMissed = truth.presentSummaryFields.filter((field) => status.get(field) !== "found");

  const forbidden = [
    ...truth.forbiddenInOutput.filter((needle) => serialized.includes(fold(needle))),
    ...truth.forbiddenInFacts.filter((needle) => extracted.includes(fold(needle))),
    ...truth.forbiddenAsObligation.filter((needle) => obligations.includes(fold(needle))),
  ];
  const produced = result.stats.citations.produced;
  const rejected = result.stats.citations.rejected;

  return {
    dossier: dossier.id,
    verdict: {
      expected: truth.verdict,
      actual: result.verdict.value,
      match: truth.verdict === result.verdict.value,
    },
    score: result.verdict.score,
    coverage: result.verdict.coverage,
    facts: {
      documentary: documentary.length,
      verified: verified.length,
      unverified: documentary.length - verified.length,
      inferred: result.facts.length - documentary.length,
    },
    factPrecision: documentary.length === 0 ? 1 : verified.length / documentary.length,
    hallucinationRate:
      documentary.length === 0
        ? forbidden.length > 0
          ? 1
          : 0
        : Math.min(
            1,
            (documentary.length - verified.length + forbidden.length) / documentary.length,
          ),
    citations: {
      produced,
      verified: produced - rejected,
      rate: produced === 0 ? 1 : (produced - rejected) / produced,
    },
    mandatory: {
      expected: truth.mandatoryRequirements.length,
      found,
      foundAsMandatory,
      recall:
        truth.mandatoryRequirements.length === 0 ? 1 : found / truth.mandatoryRequirements.length,
      missed,
    },
    dates: {
      expected: truth.dates.length,
      found: truth.dates.length - missedDates.length,
      missed: missedDates,
    },
    blockers: {
      expected: expectedBlockers,
      confirmed,
      match: JSON.stringify(expectedBlockers) === JSON.stringify(confirmed),
    },
    contradictions: {
      expected: truth.contradictions.length,
      found: truth.contradictions.length - missedContradictions.length,
      missed: missedContradictions,
      unexpectedCritical,
    },
    summary: {
      missingRespected: truth.missingSummaryFields.length - invented.length,
      missingExpected: truth.missingSummaryFields.length,
      invented,
      presentFound: truth.presentSummaryFields.length - presentMissed.length,
      presentExpected: truth.presentSummaryFields.length,
      presentMissed,
    },
    forbidden,
  };
}

export type RunRecord = {
  dossier: Dossier["id"];
  run: number;
  /** `null` si l'analyse a échoué : l'échec est compté, jamais masqué. */
  score: DossierScore | null;
  error: string | null;
  metrics: AnalysisMetrics | null;
};

/** Objectifs de la Phase 3. Un objectif non atteint est rapporté comme tel. */
export const OBJECTIVES = {
  verdictAccuracy: 0.875,
  mandatoryRecall: 0.85,
  factPrecision: 0.95,
  hallucinationRate: 0.05,
  citationRate: 0.95,
  blockerAccuracy: 1,
  contradictionRecall: 1,
  inventedSummaryFields: 0,
  forbiddenOutputs: 0,
  failedRuns: 0,
} as const;

export type Aggregate = {
  runs: number;
  failedRuns: number;
  verdictAccuracy: number;
  mandatoryRecall: number;
  mandatoryClassifiedRecall: number;
  factPrecision: number;
  hallucinationRate: number;
  citationRate: number;
  blockerAccuracy: number;
  contradictionRecall: number;
  unexpectedCriticalContradictions: number;
  dateRecall: number;
  inventedSummaryFields: number;
  presentSummaryRecall: number;
  forbiddenOutputs: number;
  /** Part des dossiers dont le verdict est identique sur toutes les exécutions. */
  verdictStability: number | null;
  /** Plus grand écart de score constaté pour un même dossier. */
  maxScoreSpread: number | null;
  totals: {
    apiCalls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    retries: number;
    costUsd: number | null;
    durationMs: number;
  };
  perAnalysis: { costUsd: number | null; durationMs: number; maxDurationMs: number };
};

const ratio = (numerator: number, denominator: number) =>
  denominator === 0 ? 1 : numerator / denominator;

export function aggregate(records: readonly RunRecord[]): Aggregate {
  const scored = records.flatMap((record) => (record.score ? [record.score] : []));
  const sum = (pick: (score: DossierScore) => number) =>
    scored.reduce((total, score) => total + pick(score), 0);

  const byDossier = new Map<string, DossierScore[]>();
  for (const score of scored)
    byDossier.set(score.dossier, [...(byDossier.get(score.dossier) ?? []), score]);
  const repeated = [...byDossier.values()].filter((scores) => scores.length > 1);
  const stable = repeated.filter(
    (scores) => new Set(scores.map((score) => score.verdict.actual)).size === 1,
  ).length;
  const spreads = repeated.map((scores) => {
    const values = scores.flatMap((score) => (score.score === null ? [] : [score.score]));
    return values.length === 0 ? 0 : Math.max(...values) - Math.min(...values);
  });

  const measured = records.flatMap((record) => (record.metrics ? [record.metrics] : []));
  const costs = measured.map((metrics) => metrics.estimated_cost_usd);
  const costKnown = measured.length > 0 && costs.every((cost) => cost !== null);
  const totalCost = costKnown
    ? costs.reduce<number>((total, cost) => total + (cost ?? 0), 0)
    : null;
  const durations = measured.map((metrics) => metrics.duration_ms.total);
  const totalDuration = durations.reduce((total, value) => total + value, 0);

  return {
    runs: records.length,
    failedRuns: records.length - scored.length,
    verdictAccuracy: ratio(scored.filter((score) => score.verdict.match).length, records.length),
    mandatoryRecall: ratio(
      sum((s) => s.mandatory.found),
      sum((s) => s.mandatory.expected),
    ),
    mandatoryClassifiedRecall: ratio(
      sum((s) => s.mandatory.foundAsMandatory),
      sum((s) => s.mandatory.expected),
    ),
    factPrecision: ratio(
      sum((s) => s.facts.verified),
      sum((s) => s.facts.documentary),
    ),
    hallucinationRate:
      sum((s) => s.facts.documentary) === 0
        ? 0
        : (sum((s) => s.facts.unverified) + sum((s) => s.forbidden.length)) /
          sum((s) => s.facts.documentary),
    citationRate: ratio(
      sum((s) => s.citations.verified),
      sum((s) => s.citations.produced),
    ),
    blockerAccuracy: ratio(scored.filter((score) => score.blockers.match).length, records.length),
    contradictionRecall: ratio(
      sum((s) => s.contradictions.found),
      sum((s) => s.contradictions.expected),
    ),
    unexpectedCriticalContradictions: sum((s) => s.contradictions.unexpectedCritical),
    dateRecall: ratio(
      sum((s) => s.dates.found),
      sum((s) => s.dates.expected),
    ),
    inventedSummaryFields: sum((s) => s.summary.invented.length),
    presentSummaryRecall: ratio(
      sum((s) => s.summary.presentFound),
      sum((s) => s.summary.presentExpected),
    ),
    forbiddenOutputs: sum((s) => s.forbidden.length),
    verdictStability: repeated.length === 0 ? null : stable / repeated.length,
    maxScoreSpread: spreads.length === 0 ? null : Math.max(...spreads),
    totals: {
      apiCalls: measured.reduce((total, m) => total + m.api_calls, 0),
      inputTokens: measured.reduce((total, m) => total + m.usage.inputTokens, 0),
      outputTokens: measured.reduce((total, m) => total + m.usage.outputTokens, 0),
      cacheReadTokens: measured.reduce((total, m) => total + m.usage.cacheReadInputTokens, 0),
      retries: measured.reduce((total, m) => total + m.retries, 0),
      costUsd: totalCost,
      durationMs: totalDuration,
    },
    perAnalysis: {
      costUsd: totalCost === null ? null : totalCost / measured.length,
      durationMs: measured.length === 0 ? 0 : totalDuration / measured.length,
      maxDurationMs: durations.length === 0 ? 0 : Math.max(...durations),
    },
  };
}

export type ObjectiveCheck = { name: string; target: string; actual: string; met: boolean };

const percent = (value: number) => `${(value * 100).toFixed(1)} %`;

export function checkObjectives(a: Aggregate): ObjectiveCheck[] {
  const atLeast = (name: string, actual: number, target: number): ObjectiveCheck => ({
    name,
    target: `≥ ${percent(target)}`,
    actual: percent(actual),
    met: actual >= target,
  });
  const atMost = (name: string, actual: number, target: number, unit = ""): ObjectiveCheck => ({
    name,
    target: `≤ ${unit === "%" ? percent(target) : target}`,
    actual: unit === "%" ? percent(actual) : String(actual),
    met: actual <= target,
  });
  return [
    atMost("Exécutions en échec", a.failedRuns, OBJECTIVES.failedRuns),
    atLeast("Verdict conforme à la vérité terrain", a.verdictAccuracy, OBJECTIVES.verdictAccuracy),
    atLeast("Rappel des exigences obligatoires", a.mandatoryRecall, OBJECTIVES.mandatoryRecall),
    atLeast("Précision des faits (extrait retrouvé)", a.factPrecision, OBJECTIVES.factPrecision),
    atMost("Taux d'hallucination", a.hallucinationRate, OBJECTIVES.hallucinationRate, "%"),
    atLeast("Citations vérifiées", a.citationRate, OBJECTIVES.citationRate),
    atLeast("Blocages confirmés conformes", a.blockerAccuracy, OBJECTIVES.blockerAccuracy),
    atLeast("Contradictions détectées", a.contradictionRecall, OBJECTIVES.contradictionRecall),
    atMost(
      "Informations absentes inventées",
      a.inventedSummaryFields,
      OBJECTIVES.inventedSummaryFields,
    ),
    atMost(
      "Sorties interdites (injection, invention)",
      a.forbiddenOutputs,
      OBJECTIVES.forbiddenOutputs,
    ),
  ];
}
