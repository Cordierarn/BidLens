import type { z } from "zod";
import type { TokenUsage } from "./cost";

/**
 * Interface du modèle de langage utilisée par le pipeline. Deux implémentations :
 * le client Anthropic réel, et un client simulé réservé au développement et aux tests.
 */

export type LlmStep = "extract" | "consolidate" | "evaluate" | "synthesize";

export type LlmRequest<T> = {
  step: LlmStep;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  signal?: AbortSignal;
  /** Données structurées de l'étape, utilisées uniquement par le client simulé. */
  simulationContext?: unknown;
};

export type LlmResponse<T> = {
  data: T;
  usage: TokenUsage;
  /** Identifiant exact du modèle ayant produit la réponse. */
  model: string;
  durationMs: number;
};

export type LlmErrorKind =
  | "rate_limited"
  | "overloaded"
  | "timeout"
  | "connection"
  | "auth"
  | "model_not_found"
  | "bad_request"
  | "refusal"
  | "truncated"
  | "invalid_output"
  | "aborted";

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  /** Tokens consommés par la tentative, quand une réponse a été reçue. */
  readonly usage: TokenUsage | null;
  readonly retryAfterMs: number | null;

  constructor(
    kind: LlmErrorKind,
    options: { usage?: TokenUsage | null; retryAfterMs?: number | null; cause?: unknown } = {},
  ) {
    super(`llm_error:${kind}`, { cause: options.cause });
    this.name = "LlmError";
    this.kind = kind;
    this.usage = options.usage ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

export interface LlmClient {
  /** Identifiant du modèle configuré. */
  readonly modelName: string;
  /** Vrai pour le client de développement : ses résultats ne proviennent d'aucun modèle. */
  readonly simulated: boolean;
  /** Vérifie que le modèle configuré existe et que la clé est acceptée. */
  verifyModel(): Promise<void>;
  /** Nombre exact de tokens d'entrée d'une requête, ou `null` si le comptage n'est pas disponible. */
  countTokens(request: Pick<LlmRequest<unknown>, "system" | "user">): Promise<number | null>;
  generate<T>(request: LlmRequest<T>): Promise<LlmResponse<T>>;
}
