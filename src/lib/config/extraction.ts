/**
 * Paramètres du pipeline documentaire, centralisés.
 *
 * Toute modification qui change le découpage ou le texte produit doit s'accompagner d'un
 * changement de EXTRACTION_VERSION : les repères (page, section) d'un document ne sont
 * stables que pour un même document et une même version.
 */
export const EXTRACTION_VERSION = "extract-1";

/** Garde-fous contre les documents disproportionnés ou malveillants. */
export const EXTRACTION_LIMITS = {
  /** Nombre maximal de pages d'un PDF. */
  maxPdfPages: 500,
  /** Nombre maximal de sections produites pour un DOCX. */
  maxDocxSections: 1500,
  /** Volume maximal de texte extrait, tous segments confondus. */
  maxTotalChars: 3_000_000,
  /** Durée maximale d'une extraction, vérifiée entre chaque page. */
  maxDurationMs: 60_000,
  docx: {
    /** Nombre maximal d'entrées dans l'archive. */
    maxEntries: 2_000,
    /** Taille décompressée maximale d'une partie XML (contrôlée par décompression réelle). */
    maxXmlPartBytes: 40 * 1024 * 1024,
    /** Taille décompressée maximale cumulée des parties XML. */
    maxTotalXmlBytes: 80 * 1024 * 1024,
    /** Taille décompressée déclarée maximale de l'archive entière. */
    maxDeclaredTotalBytes: 300 * 1024 * 1024,
  },
} as const;

/** Seuils de qualité d'extraction (caractères = caractères non blancs). */
export const QUALITY_THRESHOLDS = {
  page: {
    /** En dessous, la page est considérée comme presque vide. */
    nearlyEmptyChars: 20,
    /** En dessous, la page est au mieux « partielle ». */
    partialChars: 200,
    /** Part minimale de caractères exploitables pour ne pas être « médiocre ». */
    poorUsableRatio: 0.6,
    /** Part minimale de caractères exploitables pour être « bonne ». */
    goodUsableRatio: 0.85,
  },
  /** Un PDF qui franchit l'un de ces seuils est considéré comme scanné ou inexploitable. */
  pdf: {
    minTotalChars: 200,
    minAverageCharsPerPage: 100,
    maxNearlyEmptyPageRatio: 0.5,
    minUsableRatio: 0.6,
  },
  /** Un DOCX dont le texte est inférieur à ce seuil est considéré comme vide. */
  docx: {
    minTotalChars: 20,
  },
} as const;

/** Découpage d'un DOCX en sections (voir docs/document-pipeline.md). */
export const SEGMENTATION = {
  /** Un titre de niveau inférieur ou égal ouvre une nouvelle section. */
  maxHeadingLevel: 3,
  /** Taille visée : au-delà, la section est close avant le bloc suivant. */
  targetChars: 3_000,
  /** Taille maximale d'un bloc isolé avant découpage forcé. */
  hardMaxChars: 6_000,
} as const;
