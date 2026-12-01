/**
 * Paramètres du moteur d'analyse IA, centralisés.
 *
 * Trois versions identifient la méthode qui a produit un résultat ; elles sont enregistrées
 * avec chaque analyse. Toute évolution des prompts, du schéma ou du calcul doit changer la
 * version correspondante.
 */
export const RESULT_SCHEMA_VERSION = "result-1";
export const PROMPT_VERSION = "prompts-1";

/** Budget de tokens et plafonds d'appels : aucun document ne peut déclencher une dépense incontrôlée. */
export const ANALYSIS_LIMITS = {
  /** Tokens d'entrée visés par lot d'extraction (texte du document uniquement). */
  targetBatchInputTokens: 30_000,
  /** Plafond dur par appel, vérifié par le comptage de l'API avant l'envoi. */
  maxCallInputTokens: 60_000,
  /** Nombre maximal de lots : au-delà, l'analyse est refusée, jamais tronquée. */
  maxBatches: 10,
  /** Tokens d'entrée cumulés maximaux pour une analyse complète. */
  maxTotalInputTokens: 400_000,
  /** Tokens de sortie maximaux par appel. */
  maxOutputTokens: {
    extract: 16_000,
    consolidate: 6_000,
    evaluate: 6_000,
    synthesize: 8_000,
  },
  /** Appels au modèle par analyse, relances comprises. */
  maxCallsPerAnalysis: 24,
  /** Estimation prudente quand le comptage exact n'est pas disponible. */
  estimatedCharsPerToken: 2.8,
  /** Nombre maximal de faits transmis aux étapes de consolidation, d'évaluation et de synthèse. */
  maxFactsForReasoning: 400,
} as const;

export const CITATION_RULES = {
  /** En dessous, un extrait est trop court pour constituer une preuve. */
  minQuoteChars: 12,
  maxQuoteChars: 600,
  /** Nombre de repères voisins examinés de chaque côté. */
  neighborDistance: 1,
} as const;

export const DEDUPLICATION = {
  /** Similarité minimale (Jaccard sur les mots) pour fusionner deux faits de même type. */
  minSimilarity: 0.88,
} as const;

/** Exécution des jobs. */
export const WORKER = {
  /** Durée d'un bail ; il est prolongé par battement pendant les appels longs. */
  leaseSeconds: 120,
  heartbeatIntervalMs: 30_000,
  /** Tentatives par étape, première comprise. */
  maxStageAttempts: 3,
  /** Lancements d'analyse IA par document (protection des coûts). */
  maxRunsPerAnalysis: 3,
  /** Durée maximale d'un appel au modèle. */
  callTimeoutMs: 170_000,
  /** Budget de temps d'une invocation ; au-delà, le job est rendu pour être repris. */
  invocationBudgetMs: 240_000,
  /** Temps minimal restant pour entamer une étape faisant appel au modèle. */
  minTimeForModelStepMs: 180_000,
} as const;

export const RETRY = {
  baseDelayMs: 5_000,
  maxDelayMs: 120_000,
  /** Part aléatoire de l'attente (0,5 = entre 50 % et 100 % du délai calculé). */
  jitterRatio: 0.5,
} as const;
