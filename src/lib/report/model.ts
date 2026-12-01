import type { AnalysisResult } from "@/lib/ai/result";
import { isVerified, type Blocker, type Contradiction, type Fact } from "@/lib/ai/types";
import type { AnalysisJobStage, AnalysisJobStatus } from "@/lib/analysis/status";

/**
 * Modèle de présentation du rapport : regroupe et trie le résultat enregistré pour
 * l'affichage. Fonctions pures, sans accès aux données.
 *
 * Règle centrale : un élément dont l'extrait n'a pas été retrouvé dans le document n'est
 * jamais mélangé aux éléments vérifiés ; il est rangé à part et présenté comme non vérifié.
 */

/** Nature de la preuve associée à un élément, qui commande son apparence. */
export type EvidenceKind = "verified" | "inference" | "unverified";

export function evidenceKind(fact: Pick<Fact, "basis" | "verification_status">): EvidenceKind {
  if (fact.basis === "inference") return "inference";
  return isVerified(fact) ? "verified" : "unverified";
}

/** Éléments d'une rubrique, séparés selon la solidité de leur preuve. */
export type FactGroups = { verified: Fact[]; inferred: Fact[]; unverified: Fact[] };

function split(facts: Fact[]): FactGroups {
  return {
    verified: facts.filter((fact) => evidenceKind(fact) === "verified"),
    inferred: facts.filter((fact) => evidenceKind(fact) === "inference"),
    unverified: facts.filter((fact) => evidenceKind(fact) === "unverified"),
  };
}

const OBLIGATION_ORDER = ["mandatory", "ambiguous", "recommended", "undetermined"];
const SEVERITY_ORDER = ["high", "medium", "low"];
const PRIORITY_ORDER = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

const rank = (order: readonly string[], value: string | null | undefined) => {
  const index = order.indexOf(value ?? "");
  return index === -1 ? order.length : index;
};

/** Tri stable : à rang égal, l'ordre d'apparition dans le document est conservé. */
function sortBy<T>(items: readonly T[], key: (item: T) => number | string): T[] {
  return items
    .map((item, index) => ({ item, index, key: key(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index))
    .map((entry) => entry.item);
}

export type ReportModel = {
  factsById: ReadonlyMap<string, Fact>;
  blockers: { confirmed: Blocker[]; potential: Blocker[] };
  strengths: AnalysisResult["evaluation"]["strengths"];
  clarifications: {
    critical: AnalysisResult["missing_information"];
    other: AnalysisResult["missing_information"];
  };
  dates: FactGroups;
  requirements: FactGroups;
  deliverables: FactGroups;
  documents: FactGroups;
  risks: FactGroups;
  contradictions: Contradiction[];
  questions: AnalysisResult["questions"];
  /** Nombre d'éléments affichés par rubrique (ancres du sommaire). */
  counts: Record<ReportSection, number>;
};

export const REPORT_SECTIONS = [
  "blockers",
  "strengths",
  "clarify",
  "dates",
  "requirements",
  "deliverables",
  "documents",
  "risks",
  "contradictions",
  "questions",
  "plan",
  "scoring",
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

const size = (groups: FactGroups) =>
  groups.verified.length + groups.inferred.length + groups.unverified.length;

export function buildReportModel(result: AnalysisResult): ReportModel {
  const ofType = (type: Fact["type"]) => result.facts.filter((fact) => fact.type === type);

  const dates = split(
    // Dates normalisées d'abord, par ordre chronologique ; les autres ensuite, dans l'ordre du document.
    sortBy(ofType("date"), (fact) => fact.attributes.normalized_value ?? "9999-99-99"),
  );
  const requirements = split(
    sortBy(ofType("requirement"), (fact) => rank(OBLIGATION_ORDER, fact.attributes.obligation)),
  );
  const deliverables = split(ofType("deliverable"));
  const documents = split(ofType("document"));
  const risks = split(
    sortBy(ofType("risk"), (fact) => rank(SEVERITY_ORDER, fact.attributes.severity)),
  );
  const blockers = {
    confirmed: result.evaluation.blockers.filter((blocker) => blocker.status === "confirmed"),
    potential: result.evaluation.blockers.filter((blocker) => blocker.status === "potential"),
  };
  const clarifications = {
    critical: result.missing_information.filter((item) => item.critical),
    other: result.missing_information.filter((item) => !item.critical),
  };
  const contradictions = sortBy(result.contradictions, (item) =>
    item.critical ? -1 : rank(SEVERITY_ORDER, item.severity),
  );
  const questions = sortBy(result.questions, (item) => rank(PRIORITY_ORDER, item.priority));

  return {
    factsById: new Map(result.facts.map((fact) => [fact.id, fact])),
    blockers,
    strengths: result.evaluation.strengths,
    clarifications,
    dates,
    requirements,
    deliverables,
    documents,
    risks,
    contradictions,
    questions,
    counts: {
      blockers: result.evaluation.blockers.length,
      strengths: result.evaluation.strengths.length,
      clarify: result.missing_information.length,
      dates: size(dates),
      requirements: size(requirements),
      deliverables: size(deliverables),
      documents: size(documents),
      risks: size(risks),
      contradictions: contradictions.length,
      questions: questions.length,
      plan: result.response_plan.length,
      scoring: result.evaluation.dimensions.length,
    },
  };
}

/** Étapes présentées à l'utilisateur pendant le traitement (états réels, sans pourcentage). */
export const PROGRESS_STEPS = [
  "prepare",
  "extract_facts",
  "verify_citations",
  "qualify",
  "score",
  "synthesize",
  "done",
] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];

const STAGE_TO_STEP: Record<AnalysisJobStage, ProgressStep> = {
  prepare: "prepare",
  extract_facts: "extract_facts",
  verify_citations: "verify_citations",
  consolidate: "qualify",
  evaluate: "qualify",
  score: "score",
  synthesize: "synthesize",
  finalize: "synthesize",
};

/** Étape métier correspondant à l'état réel du job enregistré en base. */
export function progressStep(
  job: { status: AnalysisJobStatus; stage: AnalysisJobStage } | null,
): ProgressStep {
  if (!job) return "prepare";
  if (job.status === "succeeded") return "done";
  return STAGE_TO_STEP[job.stage];
}

export type StepState = "done" | "active" | "pending";

export function stepStates(current: ProgressStep): { step: ProgressStep; state: StepState }[] {
  const position = PROGRESS_STEPS.indexOf(current);
  return PROGRESS_STEPS.map((step, index) => ({
    step,
    state:
      current === "done" || index < position ? "done" : index === position ? "active" : "pending",
  }));
}
