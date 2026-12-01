import { RETRY } from "@/lib/config/analysis";
import { ConfigError, type ErrorCode } from "@/lib/errors/app-error";
import { AnalysisTooLargeError } from "./batching";
import { LlmError, type LlmErrorKind } from "./llm";
import type { TokenUsage } from "./cost";

/** Dépassement du budget de tokens ou d'appels d'une analyse. */
export class AnalysisBudgetError extends Error {
  constructor(readonly reason: "input_tokens" | "calls" | "call_input_tokens") {
    super(`analysis_budget_exceeded:${reason}`);
    this.name = "AnalysisBudgetError";
  }
}

/**
 * Le modèle configuré n'est plus celui avec lequel l'analyse a commencé. On ne poursuit jamais
 * une analyse avec un autre modèle : le résultat doit provenir d'un seul modèle, enregistré.
 */
export class ModelChangedError extends Error {
  constructor(
    readonly started: string,
    readonly configured: string,
  ) {
    super("analysis_model_changed");
    this.name = "ModelChangedError";
  }
}

export type Failure = {
  /** Code stable enregistré sur le job et l'analyse. */
  code: ErrorCode;
  /** Vrai pour un incident passager : une nouvelle tentative a un sens. */
  retryable: boolean;
  retryAfterMs: number | null;
  usage: TokenUsage | null;
};

const BY_KIND: Record<LlmErrorKind, { code: ErrorCode; retryable: boolean }> = {
  // Incidents passagers : nouvelle tentative avec attente.
  rate_limited: { code: "ai_rate_limited", retryable: true },
  overloaded: { code: "ai_unavailable", retryable: true },
  timeout: { code: "ai_timeout", retryable: true },
  connection: { code: "ai_unavailable", retryable: true },
  aborted: { code: "ai_timeout", retryable: true },
  // Sortie inexploitable : un nouvel essai peut aboutir, dans la limite des tentatives.
  truncated: { code: "model_output_invalid", retryable: true },
  invalid_output: { code: "model_output_invalid", retryable: true },
  // Erreurs permanentes : aucune boucle de relance.
  auth: { code: "ai_auth_failed", retryable: false },
  model_not_found: { code: "model_not_found", retryable: false },
  bad_request: { code: "ai_request_invalid", retryable: false },
  refusal: { code: "model_refused", retryable: false },
};

export function classifyFailure(error: unknown): Failure {
  if (error instanceof LlmError) {
    return { ...BY_KIND[error.kind], retryAfterMs: error.retryAfterMs, usage: error.usage };
  }
  if (error instanceof AnalysisTooLargeError) {
    return { code: "analysis_too_large", retryable: false, retryAfterMs: null, usage: null };
  }
  if (error instanceof AnalysisBudgetError) {
    return { code: "analysis_budget_exceeded", retryable: false, retryAfterMs: null, usage: null };
  }
  if (error instanceof ModelChangedError) {
    return { code: "model_changed", retryable: false, retryAfterMs: null, usage: null };
  }
  if (error instanceof ConfigError) {
    return { code: "ai_not_configured", retryable: false, retryAfterMs: null, usage: null };
  }
  // Erreur interne inattendue (base, réseau) : traitée comme passagère, dans la limite des tentatives.
  return { code: "analysis_failed", retryable: true, retryAfterMs: null, usage: null };
}

/**
 * Attente avant la tentative suivante : exponentielle, plafonnée, avec une part aléatoire pour
 * éviter que plusieurs jobs ne réessaient au même instant. Un délai imposé par l'API est
 * respecté s'il est plus long.
 *
 * @param failedAttempts nombre de tentatives déjà échouées pour cette étape (1 après le premier échec)
 */
export function retryDelayMs(
  failedAttempts: number,
  options: { retryAfterMs?: number | null; random?: () => number } = {},
): number {
  const random = options.random ?? Math.random;
  const exponential = Math.min(
    RETRY.maxDelayMs,
    RETRY.baseDelayMs * 2 ** Math.max(0, failedAttempts - 1),
  );
  const jittered = exponential * (1 - RETRY.jitterRatio + RETRY.jitterRatio * random());
  const floor = Math.min(options.retryAfterMs ?? 0, RETRY.maxDelayMs);
  return Math.round(Math.max(jittered, floor));
}
