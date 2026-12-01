/**
 * Méthode de calcul du score et du verdict — configuration versionnée.
 *
 * Le modèle ne produit jamais le score global. Il propose, pour certaines dimensions, un
 * niveau parmi cinq ; le code convertit, contrôle, pondère et décide.
 */
export const SCORING_VERSION = "scoring-1";

export const SCORE_DIMENSIONS = [
  "technical_fit",
  "eligibility",
  "schedule",
  "geography",
  "budget",
  "contractual_risk",
  "information_completeness",
] as const;
export type ScoreDimension = (typeof SCORE_DIMENSIONS)[number];

/** Dimensions pour lesquelles le modèle propose un niveau. Les autres sont calculées par le code. */
export const MODEL_DIMENSIONS = [
  "technical_fit",
  "eligibility",
  "schedule",
  "geography",
  "budget",
] as const;
export type ModelDimension = (typeof MODEL_DIMENSIONS)[number];

export const CRITERIA_KEYS = [
  "expertise",
  "certifications",
  "technologies",
  "excluded_sectors",
  "geographic_scope",
  "minimum_budget",
  "maximum_budget",
  "capacity_notes",
  "minimum_lead_time_days",
] as const;
export type CriterionKey = (typeof CRITERIA_KEYS)[number];

export const SCORING = {
  /** Pondérations en pourcentage ; leur somme vaut 100. */
  weights: {
    technical_fit: 30,
    eligibility: 20,
    schedule: 15,
    geography: 10,
    budget: 10,
    contractual_risk: 10,
    information_completeness: 5,
  } satisfies Record<ScoreDimension, number>,

  /** Conversion des niveaux proposés par le modèle. */
  levels: { strong: 100, good: 75, partial: 50, weak: 25, none: 0 },

  /**
   * Critères de l'entreprise sans lesquels une dimension ne peut pas être évaluée.
   * Il suffit qu'un des critères listés soit renseigné.
   */
  requiredCriteria: {
    technical_fit: ["expertise", "technologies"],
    eligibility: ["certifications"],
    schedule: ["minimum_lead_time_days", "capacity_notes"],
    geography: ["geographic_scope"],
    budget: ["minimum_budget", "maximum_budget"],
  } satisfies Record<ModelDimension, CriterionKey[]>,

  /** Risque contractuel : points retirés à 100 par risque vérifié, selon sa criticité. */
  riskPenalties: { high: 25, medium: 10, low: 3 },

  /** Complétude : champs de synthèse dont la présence est mesurée. */
  completenessFields: [
    "issuer",
    "subject",
    "scope",
    "location",
    "budget",
    "submission_deadline",
    "project_duration",
    "start_date",
  ],

  verdict: {
    /** Score minimal pour un GO. */
    goThreshold: 70,
    /** En dessous, NO_GO. */
    noGoBelow: 40,
    /** Couverture minimale (en %) pour qu'un score soit décisionnel. */
    minCoverage: 60,
    /** Champs de synthèse dont l'absence impose une clarification. */
    criticalFields: ["subject", "submission_deadline"],
  },

  confidence: {
    highMinCoverage: 85,
    highMinVerifiedRate: 0.9,
    lowMaxVerifiedRate: 0.7,
  },
} as const;

/**
 * Blocages. `confirmable` : le code peut établir le blocage à partir d'un fait vérifié et d'un
 * critère saisi (seuls ceux-là peuvent imposer NO_GO). Les autres restent des blocages
 * potentiels, qui imposent au plus une clarification.
 */
export const BLOCKER_TYPES = {
  certification_missing: { confirmable: true },
  excluded_sector: { confirmable: true },
  lead_time_impossible: { confirmable: true },
  geography_incompatible: { confirmable: false },
  technical_incompatible: { confirmable: false },
} as const;
export type BlockerType = keyof typeof BLOCKER_TYPES;
