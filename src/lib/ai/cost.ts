import { MODEL_PRICING, PRICING_VERSION, type ModelPricing } from "@/lib/config/pricing";

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
};

export const ZERO_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
};

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
    cacheCreationInputTokens: a.cacheCreationInputTokens + b.cacheCreationInputTokens,
  };
}

export type CostEstimate = {
  /** Coût estimé en dollars, ou `null` si un tarif nécessaire est inconnu. */
  usd: number | null;
  pricingVersion: string;
  /** Raison pour laquelle le coût n'a pas pu être estimé. */
  unknownReason: "model_not_in_pricing" | "cache_price_unknown" | null;
};

/**
 * Estime le coût à partir des tokens réellement renvoyés par l'API et de la grille tarifaire.
 * Aucune estimation n'est inventée : un tarif manquant donne un coût `null`.
 */
export function estimateCost(
  model: string,
  usage: TokenUsage,
  pricing: Record<string, ModelPricing> = MODEL_PRICING,
): CostEstimate {
  const price = pricing[model];
  if (!price)
    return { usd: null, pricingVersion: PRICING_VERSION, unknownReason: "model_not_in_pricing" };

  const missingCachePrice =
    (usage.cacheReadInputTokens > 0 && price.cacheReadPerMTok === undefined) ||
    (usage.cacheCreationInputTokens > 0 && price.cacheWritePerMTok === undefined);
  if (missingCachePrice) {
    return { usd: null, pricingVersion: PRICING_VERSION, unknownReason: "cache_price_unknown" };
  }

  const usd =
    (usage.inputTokens * price.inputPerMTok +
      usage.outputTokens * price.outputPerMTok +
      usage.cacheReadInputTokens * (price.cacheReadPerMTok ?? 0) +
      usage.cacheCreationInputTokens * (price.cacheWritePerMTok ?? 0)) /
    1_000_000;
  return {
    usd: Math.round(usd * 1_000_000) / 1_000_000,
    pricingVersion: PRICING_VERSION,
    unknownReason: null,
  };
}
