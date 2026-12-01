import {
  BLOCKER_TYPES,
  MODEL_DIMENSIONS,
  SCORE_DIMENSIONS,
  SCORING,
  SCORING_VERSION,
  type CriterionKey,
  type ModelDimension,
} from "@/lib/config/scoring";
import { normalizeForMatch } from "./citations";
import type { SummaryEntry } from "./consolidate";
import type { ConfidenceValue, EvaluationOutput } from "./schemas";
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

/**
 * Calcul déterministe du score, des blocages et du verdict.
 *
 * Entrées : faits vérifiés, critères de l'entreprise, niveaux proposés par le modèle.
 * Le modèle n'a aucun moyen d'imposer un score, un blocage ou un verdict : tout ce qu'il
 * propose est contrôlé ici, et ce qui ne peut pas l'être est écarté ou rétrogradé.
 */

export type ScoringConfig = typeof SCORING;

/** Critères réellement renseignés par l'utilisateur (une liste vide n'est pas un critère). */
export function providedCriteria(criteria: CriteriaSnapshot | null): Set<CriterionKey> {
  const provided = new Set<CriterionKey>();
  if (!criteria) return provided;
  for (const key of ["expertise", "certifications", "technologies", "excluded_sectors"] as const) {
    if (criteria[key].some((value) => value.trim() !== "")) provided.add(key);
  }
  for (const key of ["geographic_scope", "capacity_notes"] as const) {
    if (criteria[key] && criteria[key]!.trim() !== "") provided.add(key);
  }
  for (const key of ["minimum_budget", "maximum_budget", "minimum_lead_time_days"] as const) {
    if (criteria[key] !== null && criteria[key] !== undefined) provided.add(key);
  }
  return provided;
}

const compact = (text: string) => normalizeForMatch(text).replace(/[^\p{L}\p{N}]+/gu, "");

const factText = (fact: Fact) =>
  `${fact.title} ${fact.description} ${fact.sources.map((source) => source.quote).join(" ")}`;

const CONFIDENCE_RANK: Record<ConfidenceValue, number> = { low: 0, medium: 1, high: 2 };
const lowest = (values: ConfidenceValue[]): ConfidenceValue =>
  values.reduce<ConfidenceValue>(
    (min, value) => (CONFIDENCE_RANK[value] < CONFIDENCE_RANK[min] ? value : min),
    "high",
  );

const DIMENSION_LABELS = {
  technical_fit: "Adéquation technique",
  eligibility: "Certifications et éligibilité",
  schedule: "Calendrier",
  geography: "Adéquation géographique et opérationnelle",
  budget: "Budget",
  contractual_risk: "Risque contractuel",
  information_completeness: "Complétude des informations",
} as const;

export function dimensionLabel(dimension: keyof typeof DIMENSION_LABELS): string {
  return DIMENSION_LABELS[dimension];
}

function notAssessable(
  dimension: ModelDimension,
  weight: number,
  reason: string,
  missing: string[] = [],
): DimensionResult {
  return {
    dimension,
    weight,
    assessable: false,
    score: null,
    method: "model_level",
    level: "not_assessable",
    justification: reason,
    fact_ids: [],
    criteria_used: [],
    missing_information: missing,
    confidence: "low",
    not_assessable_reason: reason,
  };
}

function modelDimension(
  dimension: ModelDimension,
  evaluation: EvaluationOutput,
  facts: ReadonlyMap<string, Fact>,
  provided: ReadonlySet<CriterionKey>,
  config: ScoringConfig,
): DimensionResult {
  const weight = config.weights[dimension];
  const required = config.requiredCriteria[dimension] as readonly CriterionKey[];
  const available = required.filter((key) => provided.has(key));
  if (available.length === 0) {
    return notAssessable(
      dimension,
      weight,
      "Critère interne non renseigné : cette dimension ne peut pas être évaluée.",
      [`Critère à renseigner : ${required.join(" ou ")}`],
    );
  }

  // Sans certification obligatoire vérifiée dans le document, l'éligibilité est acquise par
  // constat, sans faire appel au jugement du modèle.
  if (dimension === "eligibility") {
    const required_certifications = [...facts.values()].filter(
      (fact) =>
        fact.type === "requirement" &&
        fact.attributes.category === "certification" &&
        fact.attributes.obligation === "mandatory" &&
        isVerified(fact),
    );
    if (required_certifications.length === 0) {
      return {
        dimension,
        weight,
        assessable: true,
        score: 100,
        method: "computed",
        level: null,
        justification:
          "Aucune certification obligatoire vérifiée n'a été identifiée dans le document.",
        fact_ids: [],
        criteria_used: ["certifications"],
        missing_information: [],
        confidence: "medium",
        not_assessable_reason: null,
      };
    }
  }

  const proposal = evaluation.dimensions.find((item) => item.dimension === dimension);
  if (!proposal || proposal.level === "not_assessable") {
    return notAssessable(
      dimension,
      weight,
      proposal?.justification ??
        "Le document ne fournit pas les éléments nécessaires à cette évaluation.",
      proposal?.missing_information ?? [],
    );
  }

  // Seuls les faits existants et vérifiés comptent comme données utilisées ; seuls les
  // critères réellement renseignés comptent comme critères utilisés.
  const factIds = proposal.fact_ids.filter((id) => {
    const fact = facts.get(id);
    return fact !== undefined && isVerified(fact);
  });
  const criteriaUsed = proposal.criteria_used.filter((key) => provided.has(key));
  if (factIds.length === 0) {
    return notAssessable(
      dimension,
      weight,
      "Aucun fait vérifié du document ne soutient cette évaluation.",
      proposal.missing_information,
    );
  }

  return {
    dimension,
    weight,
    assessable: true,
    score: config.levels[proposal.level],
    method: "model_level",
    level: proposal.level,
    justification: proposal.justification,
    fact_ids: factIds,
    criteria_used: criteriaUsed.length > 0 ? criteriaUsed : available,
    missing_information: proposal.missing_information,
    confidence: proposal.confidence,
    not_assessable_reason: null,
  };
}

function contractualRisk(facts: readonly Fact[], config: ScoringConfig): DimensionResult {
  const risks = facts.filter((fact) => fact.type === "risk" && isVerified(fact));
  const counts = { high: 0, medium: 0, low: 0 };
  for (const risk of risks) {
    const severity = risk.attributes.severity;
    if (severity === "high" || severity === "medium" || severity === "low") counts[severity]++;
  }
  const penalty =
    counts.high * config.riskPenalties.high +
    counts.medium * config.riskPenalties.medium +
    counts.low * config.riskPenalties.low;
  return {
    dimension: "contractual_risk",
    weight: config.weights.contractual_risk,
    assessable: true,
    score: Math.max(0, 100 - penalty),
    method: "computed",
    level: null,
    justification:
      risks.length === 0
        ? "Aucun risque vérifié n'a été relevé dans le document."
        : `${counts.high} risque(s) fort(s), ${counts.medium} moyen(s), ${counts.low} faible(s) vérifiés dans le document.`,
    fact_ids: risks.map((risk) => risk.id),
    criteria_used: [],
    missing_information: [],
    confidence: "medium",
    not_assessable_reason: null,
  };
}

function completeness(summary: readonly SummaryEntry[], config: ScoringConfig): DimensionResult {
  const tracked = summary.filter((entry) =>
    (config.completenessFields as readonly string[]).includes(entry.field),
  );
  const found = tracked.filter((entry) => entry.status === "found");
  const missing = tracked.filter((entry) => entry.status === "not_found");
  return {
    dimension: "information_completeness",
    weight: config.weights.information_completeness,
    assessable: true,
    score: tracked.length === 0 ? 0 : Math.round((found.length / tracked.length) * 100),
    method: "computed",
    level: null,
    justification: `${found.length} information(s) clé(s) sur ${tracked.length} trouvée(s) et vérifiée(s) dans le document.`,
    fact_ids: found.flatMap((entry) => (entry.fact_id ? [entry.fact_id] : [])),
    criteria_used: [],
    missing_information: missing.map((entry) => entry.label),
    confidence: "high",
    not_assessable_reason: null,
  };
}

/** Jours entiers entre deux dates AAAA-MM-JJ (UTC). */
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000,
  );
}

function leadTimeBlocker(
  facts: readonly Fact[],
  criteria: CriteriaSnapshot | null,
  today: string,
): Blocker[] {
  const minimum = criteria?.minimum_lead_time_days;
  if (minimum === null || minimum === undefined) return [];
  const deadlines = facts.filter(
    (fact) =>
      fact.type === "date" &&
      fact.attributes.kind === "submission_deadline" &&
      fact.attributes.normalized_value &&
      isVerified(fact),
  );
  // S'il existe plusieurs dates limites différentes, le document se contredit : on ne tranche pas.
  if (new Set(deadlines.map((fact) => fact.attributes.normalized_value)).size !== 1) return [];
  const deadline = deadlines[0]!;
  const remaining = daysBetween(today, deadline.attributes.normalized_value!);
  if (remaining >= minimum) return [];
  return [
    {
      type: "lead_time_impossible",
      status: "confirmed",
      condition: `Délai de réponse restant (${remaining} jour(s)) inférieur au délai minimal acceptable (${minimum} jour(s)).`,
      fact_id: deadline.id,
      criterion: "minimum_lead_time_days",
      criterion_value: String(minimum),
      evidence: deadline.sources[0]?.quote ?? deadline.description,
      verification_status: deadline.verification_status,
    },
  ];
}

/**
 * Contrôle les blocages proposés par le modèle. Un blocage n'est `confirmed` que si le code
 * peut l'établir lui-même ; sinon il est au mieux `potential`, ou écarté.
 */
function reviewBlockerCandidates(
  evaluation: EvaluationOutput,
  facts: ReadonlyMap<string, Fact>,
  criteria: CriteriaSnapshot | null,
  provided: ReadonlySet<CriterionKey>,
): Blocker[] {
  const blockers: Blocker[] = [];
  if (!criteria) return blockers;

  for (const candidate of evaluation.blocker_candidates) {
    const fact = facts.get(candidate.fact_id);
    // Jamais de blocage sur une supposition : il faut un fait vérifié et un critère saisi.
    if (!fact || !isVerified(fact)) continue;
    if (candidate.type === "lead_time_impossible") continue; // établi uniquement par le calcul

    const base = {
      type: candidate.type,
      fact_id: fact.id,
      evidence:
        fact.sources.find((source) => source.status !== "UNVERIFIED")?.quote ?? fact.description,
      verification_status: fact.verification_status,
    };
    const haystack = compact(factText(fact));

    if (candidate.type === "certification_missing") {
      if (!provided.has("certifications")) continue;
      const required = compact(candidate.required_value);
      const namedInDocument = required.length >= 3 && haystack.includes(required);
      const held = criteria.certifications.map(compact).filter((value) => value.length >= 3);
      const isHeld = held.some((value) => value.includes(required) || required.includes(value));
      const mandatory = fact.type === "requirement" && fact.attributes.obligation === "mandatory";
      if (!namedInDocument || isHeld) continue;
      blockers.push({
        ...base,
        status: mandatory ? "confirmed" : "potential",
        condition: mandatory
          ? `Certification obligatoire non détenue : ${candidate.required_value}.`
          : `Certification demandée non détenue (caractère obligatoire non établi) : ${candidate.required_value}.`,
        criterion: "certifications",
        criterion_value: criteria.certifications.join(", "),
      });
    } else if (candidate.type === "excluded_sector") {
      if (!provided.has("excluded_sectors")) continue;
      const sector = criteria.excluded_sectors.find((value) => {
        const key = compact(value);
        return key.length >= 3 && haystack.includes(key);
      });
      if (!sector) continue;
      blockers.push({
        ...base,
        status: "confirmed",
        condition: `Le dossier relève d'un secteur exclu par l'entreprise : ${sector}.`,
        criterion: "excluded_sectors",
        criterion_value: sector,
      });
    } else {
      // Incompatibilité géographique ou technique : jugement du modèle, à confirmer par un humain.
      const criterion: CriterionKey =
        candidate.type === "geography_incompatible" ? "geographic_scope" : candidate.criterion;
      if (!provided.has(criterion) || BLOCKER_TYPES[candidate.type].confirmable) continue;
      blockers.push({
        ...base,
        status: "potential",
        condition: candidate.explanation,
        criterion,
        criterion_value: candidate.criterion_value,
      });
    }
  }
  return blockers;
}

function dedupeBlockers(blockers: Blocker[]): Blocker[] {
  const seen = new Set<string>();
  return blockers.filter((blocker) => {
    const key = `${blocker.type}|${blocker.fact_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type ScoringInput = {
  facts: readonly Fact[];
  summary: readonly SummaryEntry[];
  contradictions: readonly Contradiction[];
  missingInformation: readonly MissingInformation[];
  criteria: CriteriaSnapshot | null;
  evaluation: EvaluationOutput;
  citations: CitationStats;
  /** Date du jour (AAAA-MM-JJ, UTC), fournie par l'appelant pour un calcul reproductible. */
  today: string;
};

export function computeScore(input: ScoringInput, config: ScoringConfig = SCORING): ScoreOutcome {
  const factsById = new Map(input.facts.map((fact) => [fact.id, fact]));
  const provided = providedCriteria(input.criteria);

  const dimensions: DimensionResult[] = SCORE_DIMENSIONS.map((dimension) => {
    if (dimension === "contractual_risk") return contractualRisk(input.facts, config);
    if (dimension === "information_completeness") return completeness(input.summary, config);
    return modelDimension(dimension, input.evaluation, factsById, provided, config);
  });

  // Une dimension non évaluable est retirée du calcul : elle ne reçoit aucune note par défaut.
  const assessable = dimensions.filter(
    (dimension) => dimension.assessable && dimension.score !== null,
  );
  const totalWeight = dimensions.reduce((sum, dimension) => sum + dimension.weight, 0);
  const assessedWeight = assessable.reduce((sum, dimension) => sum + dimension.weight, 0);
  const coverage = totalWeight === 0 ? 0 : Math.round((assessedWeight / totalWeight) * 100);
  const score =
    assessedWeight === 0
      ? null
      : Math.round(
          assessable.reduce((sum, dimension) => sum + dimension.score! * dimension.weight, 0) /
            assessedWeight,
        );

  const blockers = dedupeBlockers([
    ...leadTimeBlocker(input.facts, input.criteria, input.today),
    ...reviewBlockerCandidates(input.evaluation, factsById, input.criteria, provided),
  ]);
  const confirmed = blockers.filter((blocker) => blocker.status === "confirmed");
  const potential = blockers.filter((blocker) => blocker.status === "potential");
  const criticalContradictions = input.contradictions.filter((item) => item.critical);
  const criticalMissing = input.missingInformation.filter((item) => item.critical);

  const reasons: VerdictReason[] = [];
  let verdict: VerdictValue;
  const rules = config.verdict;

  if (confirmed.length > 0) {
    verdict = "NO_GO";
    for (const blocker of confirmed)
      reasons.push({ code: "blocker_confirmed", detail: blocker.condition });
  } else if (coverage < rules.minCoverage || score === null) {
    verdict = "CLARIFY";
    reasons.push({
      code: "coverage_insufficient",
      detail: `Seulement ${coverage} % du score a pu être évalué (minimum ${rules.minCoverage} %).`,
    });
  } else if (score < rules.noGoBelow) {
    verdict = "NO_GO";
    reasons.push({
      code: "score_below_no_go",
      detail: `Score de ${score}/100, inférieur à ${rules.noGoBelow}.`,
    });
  } else {
    const clarifications: VerdictReason[] = [
      ...criticalContradictions.map((item): VerdictReason => ({
        code: "critical_contradiction",
        detail: item.nature,
      })),
      ...criticalMissing.map((item): VerdictReason => ({
        code: "critical_information_missing",
        detail: item.topic,
      })),
      ...potential.map((item): VerdictReason => ({
        code: "potential_blocker",
        detail: item.condition,
      })),
    ];
    if (clarifications.length > 0) {
      verdict = "CLARIFY";
      reasons.push(...clarifications);
    } else if (score >= rules.goThreshold) {
      verdict = "GO";
      reasons.push({
        code: "score_meets_go",
        detail: `Score de ${score}/100, sans blocage ni point critique à clarifier.`,
      });
    } else {
      verdict = "CLARIFY";
      reasons.push({
        code: "score_in_clarify_range",
        detail: `Score de ${score}/100, entre ${rules.noGoBelow} et ${rules.goThreshold - 1}.`,
      });
    }
  }

  const provisional = provided.size === 0;
  let confidence: ConfidenceValue;
  if (
    provisional ||
    coverage < rules.minCoverage ||
    input.citations.verified_rate < config.confidence.lowMaxVerifiedRate
  ) {
    confidence = "low";
  } else if (
    coverage >= config.confidence.highMinCoverage &&
    input.citations.verified_rate >= config.confidence.highMinVerifiedRate &&
    criticalContradictions.length === 0 &&
    lowest(assessable.map((dimension) => dimension.confidence)) !== "low"
  ) {
    confidence = "high";
  } else {
    confidence = "medium";
  }

  return {
    scoring_version: SCORING_VERSION,
    dimensions,
    score,
    coverage,
    confidence,
    blockers,
    verdict,
    reasons,
    provisional,
  };
}

export { MODEL_DIMENSIONS };
