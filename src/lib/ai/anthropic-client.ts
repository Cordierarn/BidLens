import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { WORKER } from "@/lib/config/analysis";
import type { TokenUsage } from "./cost";
import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./llm";

/**
 * Client Anthropic réel.
 *
 * - Le modèle est exactement celui de ANTHROPIC_MODEL : aucun modèle de repli, aucune
 *   substitution. Un refus du modèle est une erreur, pas une bascule.
 * - Les relances automatiques du SDK sont désactivées : elles sont gérées par la file
 *   d'attente, étape par étape, pour rester bornées et observables.
 * - La clé reste dans ce module serveur ; elle ne figure dans aucune réponse, aucun journal.
 */

function usageOf(usage: Anthropic.Usage | undefined | null): TokenUsage {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadInputTokens: usage?.cache_read_input_tokens ?? 0,
    cacheCreationInputTokens: usage?.cache_creation_input_tokens ?? 0,
  };
}

function retryAfterMs(error: InstanceType<typeof Anthropic.APIError>): number | null {
  const header = error.headers?.get?.("retry-after");
  const seconds = header ? Number(header) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/** Traduit une erreur du SDK en erreur du pipeline, du plus spécifique au plus général. */
export function toLlmError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (error instanceof Anthropic.APIUserAbortError)
    return new LlmError("aborted", { cause: error });
  if (error instanceof Anthropic.APIConnectionTimeoutError)
    return new LlmError("timeout", { cause: error });
  if (error instanceof Anthropic.NotFoundError)
    return new LlmError("model_not_found", { cause: error });
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new LlmError("auth", { cause: error });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmError("rate_limited", { retryAfterMs: retryAfterMs(error), cause: error });
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new LlmError("overloaded", { retryAfterMs: retryAfterMs(error), cause: error });
  }
  if (error instanceof Anthropic.BadRequestError)
    return new LlmError("bad_request", { cause: error });
  if (error instanceof Anthropic.APIConnectionError)
    return new LlmError("connection", { cause: error });
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0;
    if (status === 408) return new LlmError("timeout", { cause: error });
    if (status === 409 || status >= 500) return new LlmError("overloaded", { cause: error });
    return new LlmError("bad_request", { cause: error });
  }
  // Sortie reçue mais non conforme au schéma (erreur de validation levée par l'assistant du SDK).
  return new LlmError("invalid_output", { cause: error });
}

export class AnthropicLlmClient implements LlmClient {
  readonly simulated = false;
  private readonly client: Anthropic;
  private verified = false;

  constructor(
    apiKey: string,
    readonly modelName: string,
  ) {
    this.client = new Anthropic({ apiKey, maxRetries: 0, timeout: WORKER.callTimeoutMs });
  }

  async verifyModel(): Promise<void> {
    if (this.verified) return;
    try {
      await this.client.models.retrieve(this.modelName);
      this.verified = true;
    } catch (error) {
      throw toLlmError(error);
    }
  }

  async countTokens(request: Pick<LlmRequest<unknown>, "system" | "user">): Promise<number | null> {
    try {
      const result = await this.client.messages.countTokens({
        model: this.modelName,
        system: request.system,
        messages: [{ role: "user", content: request.user }],
      });
      return result.input_tokens;
    } catch (error) {
      throw toLlmError(error);
    }
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResponse<T>> {
    const startedAt = Date.now();
    let response;
    try {
      response = await this.client.messages.parse(
        {
          model: this.modelName,
          max_tokens: request.maxOutputTokens,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
          output_config: { format: zodOutputFormat(request.schema) },
        },
        { signal: request.signal },
      );
    } catch (error) {
      throw toLlmError(error);
    }

    const usage = usageOf(response.usage);
    if (response.stop_reason === "refusal") throw new LlmError("refusal", { usage });
    if (
      response.stop_reason === "max_tokens" ||
      response.stop_reason === "model_context_window_exceeded"
    ) {
      throw new LlmError("truncated", { usage });
    }
    // Revalidation locale : une sortie hors bornes est rejetée, jamais corrigée.
    const parsed = request.schema.safeParse(response.parsed_output);
    if (!parsed.success) throw new LlmError("invalid_output", { usage, cause: parsed.error });

    return { data: parsed.data, usage, model: response.model, durationMs: Date.now() - startedAt };
  }
}
