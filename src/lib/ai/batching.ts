import { ANALYSIS_LIMITS } from "@/lib/config/analysis";
import type { Segment } from "./types";

export type Batch = {
  /** Numéro du lot, à partir de 1. */
  index: number;
  /** Premier et dernier repères du lot (inclus) ; les segments d'un lot sont consécutifs. */
  from: number;
  to: number;
  segmentCount: number;
  estimatedTokens: number;
};

export type BatchPlan = {
  strategy: "single_call" | "batched";
  batches: Batch[];
  estimatedTotalTokens: number;
};

export class AnalysisTooLargeError extends Error {
  constructor(readonly reason: "segment_too_large" | "too_many_batches" | "total_budget_exceeded") {
    super(`analysis_too_large:${reason}`);
    this.name = "AnalysisTooLargeError";
  }
}

export type BatchLimits = {
  targetBatchInputTokens: number;
  maxCallInputTokens: number;
  maxBatches: number;
  maxTotalInputTokens: number;
  estimatedCharsPerToken: number;
};

/** Estimation prudente du nombre de tokens d'un texte (le comptage exact est fait par l'API). */
export function estimateTokens(
  text: string,
  charsPerToken: number = ANALYSIS_LIMITS.estimatedCharsPerToken,
): number {
  return Math.ceil(text.length / charsPerToken);
}

/**
 * Découpe déterministe du document en lots de segments consécutifs.
 *
 * Les segments sont pris dans l'ordre ; un lot est clos avant le segment qui lui ferait
 * dépasser la taille visée. Un segment n'est jamais coupé : chaque fait garde ainsi un repère
 * exact. Un document qui ne tient pas dans les plafonds est refusé — il n'est jamais tronqué.
 */
export function planBatches(
  segments: readonly Segment[],
  limits: BatchLimits = ANALYSIS_LIMITS,
): BatchPlan {
  const batches: Batch[] = [];
  let current: Batch | null = null;
  let total = 0;

  for (const segment of segments) {
    const tokens = estimateTokens(segment.text, limits.estimatedCharsPerToken);
    if (tokens > limits.maxCallInputTokens) throw new AnalysisTooLargeError("segment_too_large");
    total += tokens;

    if (current && current.estimatedTokens + tokens > limits.targetBatchInputTokens) {
      batches.push(current);
      current = null;
    }
    if (!current) {
      current = {
        index: batches.length + 1,
        from: segment.number,
        to: segment.number,
        segmentCount: 0,
        estimatedTokens: 0,
      };
    }
    current.to = segment.number;
    current.segmentCount++;
    current.estimatedTokens += tokens;
  }
  if (current) batches.push(current);

  if (batches.length > limits.maxBatches) throw new AnalysisTooLargeError("too_many_batches");
  if (total > limits.maxTotalInputTokens) throw new AnalysisTooLargeError("total_budget_exceeded");

  return {
    strategy: batches.length <= 1 ? "single_call" : "batched",
    batches,
    estimatedTotalTokens: total,
  };
}

export function segmentsOfBatch(segments: readonly Segment[], batch: Batch): Segment[] {
  return segments.filter((segment) => segment.number >= batch.from && segment.number <= batch.to);
}
