import { ZERO_USAGE, type TokenUsage } from "@/lib/ai/cost";
import {
  LlmError,
  type LlmClient,
  type LlmRequest,
  type LlmResponse,
  type LlmStep,
} from "@/lib/ai/llm";
import type {
  ConsolidationOutput,
  EvaluationOutput,
  ExtractionOutput,
  SynthesisOutput,
} from "@/lib/ai/schemas";

type Responder<T> = (
  request: LlmRequest<unknown>,
  callIndex: number,
) => T | Error | Promise<T | Error>;

export type Script = {
  extract?: Responder<ExtractionOutput>;
  consolidate?: Responder<ConsolidationOutput>;
  evaluate?: Responder<EvaluationOutput>;
  synthesize?: Responder<SynthesisOutput>;
};

export const DEFAULT_SYNTHESIS: SynthesisOutput = {
  headline: "Dossier fictif de test.",
  verdict_explanation: "Explication fictive du verdict calculé.",
  questions: [],
  response_plan: [],
};

/**
 * Modèle scripté pour les tests : il renvoie des sorties écrites à la main et enregistre
 * chaque appel reçu. Il ne sert qu'à tester le pipeline, jamais à mesurer une qualité.
 */
export class ScriptedLlm implements LlmClient {
  readonly simulated = false;
  readonly calls: { step: LlmStep; system: string; user: string }[] = [];
  verifyCalls = 0;
  countCalls = 0;
  /** Erreur à lever lors de la vérification du modèle. */
  verifyError: Error | null = null;
  /** Nombre de tokens renvoyé par le comptage ; `null` simule un comptage indisponible. */
  countedTokens: number | null = 1000;
  usage: TokenUsage = { ...ZERO_USAGE, inputTokens: 1000, outputTokens: 200 };

  constructor(
    private readonly script: Script,
    readonly modelName = "modele-de-test",
  ) {}

  callsFor(step: LlmStep): number {
    return this.calls.filter((call) => call.step === step).length;
  }

  async verifyModel(): Promise<void> {
    this.verifyCalls++;
    if (this.verifyError) throw this.verifyError;
  }

  async countTokens(): Promise<number | null> {
    this.countCalls++;
    return this.countedTokens;
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResponse<T>> {
    const index = this.callsFor(request.step);
    this.calls.push({ step: request.step, system: request.system, user: request.user });
    if (request.signal?.aborted) throw new LlmError("aborted");

    const defaults: Required<Script> = {
      extract: () => ({
        summary: [],
        requirements: [],
        deliverables: [],
        documents: [],
        dates: [],
        risks: [],
      }),
      consolidate: () => ({ contradictions: [], missing_information: [] }),
      evaluate: () => ({ dimensions: [], blocker_candidates: [], strengths: [] }),
      synthesize: () => DEFAULT_SYNTHESIS,
    };
    const responder = (this.script[request.step] ?? defaults[request.step]) as Responder<unknown>;
    const raw = await responder(request as LlmRequest<unknown>, index);
    if (raw instanceof Error) throw raw;

    // Même contrôle que le client réel : une sortie hors schéma est rejetée.
    const parsed = request.schema.safeParse(raw);
    if (!parsed.success)
      throw new LlmError("invalid_output", { usage: this.usage, cause: parsed.error });
    return { data: parsed.data, usage: this.usage, model: this.modelName, durationMs: 5 };
  }
}
