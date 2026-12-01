import type { BlockerType, CriterionKey, ScoreDimension } from "@/lib/config/scoring";
import type { ConfidenceValue, SummaryField } from "./schemas";

export type VerificationStatus =
  "VERIFIED_EXACT" | "VERIFIED_NORMALIZED" | "VERIFIED_NEIGHBOR" | "UNVERIFIED";

export type MatchMethod =
  | "exact"
  | "normalized"
  | "neighbor_exact"
  | "neighbor_normalized"
  | "neighbor_span"
  | "not_found"
  | "quote_too_short"
  | "locator_unknown";

export type Segment = { number: number; text: string };

/** Source documentaire d'un fait, avec le résultat de sa vérification par BidLens. */
export type FactSource = {
  locator: number;
  quote: string;
  status: VerificationStatus;
  method: MatchMethod;
  /** Repère où l'extrait a réellement été retrouvé, s'il diffère du repère annoncé. */
  matched_locator: number | null;
};

export type FactType = "summary" | "requirement" | "deliverable" | "document" | "date" | "risk";

export const FACT_ID_PREFIX: Record<FactType, string> = {
  summary: "SUM",
  requirement: "REQ",
  deliverable: "DEL",
  document: "DOC",
  date: "DAT",
  risk: "RSK",
};

export type Fact = {
  id: string;
  type: FactType;
  title: string;
  description: string;
  confidence: ConfidenceValue;
  /** Déterminé par BidLens après vérification, jamais par le modèle. */
  verification_status: VerificationStatus;
  /** `document` : appuyé sur un extrait. `inference` : déduction, sans preuve documentaire. */
  basis: "document" | "inference";
  sources: FactSource[];
  /** Champs propres au type (catégorie, obligation, criticité, date normalisée…). */
  attributes: Record<string, string | null>;
};

export function isVerified(fact: Pick<Fact, "verification_status">): boolean {
  return fact.verification_status !== "UNVERIFIED";
}

export type CitationStats = {
  produced: number;
  exact: number;
  normalized: number;
  neighbor: number;
  rejected: number;
  /** Part des citations retrouvées (0 à 1) ; 1 par convention s'il n'y a aucune citation. */
  verified_rate: number;
};

export type Contradiction = {
  id: string;
  fact_ids: [string, string];
  nature: string;
  explanation: string;
  severity: "low" | "medium" | "high";
  confidence: ConfidenceValue;
  /** Une contradiction critique impose une clarification. */
  critical: boolean;
  question: string;
  detected_by: "model" | "rule";
};

export type MissingInformation = {
  topic: string;
  why_it_matters: string;
  critical: boolean;
  origin: "summary_field" | "model";
  field: SummaryField | null;
};

/** Critères internes de l'entreprise, figés au lancement de l'analyse. */
export type CriteriaSnapshot = {
  expertise: string[];
  certifications: string[];
  technologies: string[];
  excluded_sectors: string[];
  geographic_scope: string | null;
  minimum_budget: number | null;
  maximum_budget: number | null;
  budget_currency: string | null;
  capacity_notes: string | null;
  minimum_lead_time_days: number | null;
};

export type DimensionResult = {
  dimension: ScoreDimension;
  weight: number;
  assessable: boolean;
  /** 0 à 100, ou `null` si la dimension n'est pas évaluable. */
  score: number | null;
  /** Origine du score : calcul du code, ou niveau proposé par le modèle puis contrôlé. */
  method: "computed" | "model_level";
  level: string | null;
  justification: string;
  fact_ids: string[];
  criteria_used: CriterionKey[];
  missing_information: string[];
  confidence: ConfidenceValue;
  /** Pourquoi la dimension n'a pas pu être évaluée. */
  not_assessable_reason: string | null;
};

export type Blocker = {
  type: BlockerType;
  /** `confirmed` : établi par le code à partir d'un fait vérifié et d'un critère saisi. */
  status: "confirmed" | "potential";
  condition: string;
  fact_id: string;
  criterion: CriterionKey;
  criterion_value: string;
  evidence: string;
  verification_status: VerificationStatus;
};

export type VerdictValue = "GO" | "CLARIFY" | "NO_GO";

export type VerdictReason = {
  code:
    | "blocker_confirmed"
    | "score_below_no_go"
    | "coverage_insufficient"
    | "critical_contradiction"
    | "critical_information_missing"
    | "potential_blocker"
    | "score_in_clarify_range"
    | "score_meets_go";
  detail: string;
};

export type ScoreOutcome = {
  scoring_version: string;
  dimensions: DimensionResult[];
  /** Score pondéré sur les seules dimensions évaluables (0 à 100), ou `null` si aucune ne l'est. */
  score: number | null;
  /** Part des pondérations effectivement évaluée (0 à 100). */
  coverage: number;
  confidence: ConfidenceValue;
  blockers: Blocker[];
  verdict: VerdictValue;
  reasons: VerdictReason[];
  /** Vrai si aucun critère interne n'a été fourni : le verdict n'est alors qu'indicatif. */
  provisional: boolean;
};
