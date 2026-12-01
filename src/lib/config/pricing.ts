/**
 * Grille tarifaire des modèles, séparée du code métier.
 *
 * Elle sert uniquement à ESTIMER le coût d'une analyse à partir des tokens réellement
 * facturés par l'API. Elle n'est pas obtenue automatiquement : vérifiez-la sur la page
 * tarifaire d'Anthropic avant toute décision, et changez PRICING_VERSION à chaque mise à jour.
 *
 * Un modèle absent de la grille donne un coût « inconnu », jamais une estimation inventée.
 */
export const PRICING_VERSION = "2026-11-03";
export const PRICING_SOURCE =
  "Documentation Anthropic, tarifs de l'API en direct, relevés le 3 novembre 2026";

export type ModelPricing = {
  /** Dollars par million de tokens d'entrée. */
  inputPerMTok: number;
  /** Dollars par million de tokens de sortie. */
  outputPerMTok: number;
  /** Dollars par million de tokens lus depuis le cache, si le tarif est connu. */
  cacheReadPerMTok?: number;
  /** Dollars par million de tokens écrits dans le cache, si le tarif est connu. */
  cacheWritePerMTok?: number;
};

export const MODEL_PRICING: Record<string, ModelPricing> = {
  "claude-opus-5-5": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
  "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10 },
  "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  "claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5 },
};
