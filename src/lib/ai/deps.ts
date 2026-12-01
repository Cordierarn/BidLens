import "server-only";
import { isProduction, readAiMode, readAnalysisEnv, readWorkerEnv } from "@/lib/env/server";
import type { EnvIssue } from "@/lib/env/parse";
import { ConfigError } from "@/lib/errors/app-error";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AnthropicLlmClient } from "./anthropic-client";
import type { LlmClient } from "./llm";
import { SimulatedLlmClient } from "./simulated-client";
import { SupabaseAnalysisData, SupabaseJobQueue } from "./supabase-queue";
import type { WorkerDeps } from "./worker";

const SIMULATED_IN_PRODUCTION: EnvIssue = {
  variable: "BIDLENS_AI_MODE",
  problem: "invalid",
  detail: "le mode simulé est interdit en production",
};

/**
 * Problèmes de configuration qui empêchent de lancer une analyse. Une liste vide signifie
 * que le moteur est utilisable. Il n'existe aucun modèle par défaut.
 */
export function aiConfigurationIssues(): EnvIssue[] {
  const mode = readAiMode();
  if (!mode.ok) return mode.issues;
  if (mode.value === "simulated") return isProduction() ? [SIMULATED_IN_PRODUCTION] : [];
  const env = readAnalysisEnv();
  return env.ok ? [] : env.issues;
}

/** Vrai si le moteur tourne avec le client simulé de développement. */
export function isSimulatedAi(): boolean {
  const mode = readAiMode();
  return mode.ok && mode.value === "simulated" && !isProduction();
}

export function getLlmClient(): LlmClient {
  const issues = aiConfigurationIssues();
  if (issues.length > 0) throw new ConfigError(issues);
  const mode = readAiMode();
  if (mode.ok && mode.value === "simulated") return new SimulatedLlmClient();
  const env = readAnalysisEnv();
  if (!env.ok) throw new ConfigError(env.issues);
  // Le modèle est exactement celui de ANTHROPIC_MODEL : jamais de substitution.
  return new AnthropicLlmClient(env.value.anthropicApiKey, env.value.anthropicModel);
}

export function getJobQueue(): SupabaseJobQueue {
  return new SupabaseJobQueue(createSupabaseAdminClient());
}

export function getWorkerDeps(): WorkerDeps {
  const admin = createSupabaseAdminClient();
  return {
    llm: getLlmClient(),
    queue: new SupabaseJobQueue(admin),
    data: new SupabaseAnalysisData(admin),
    now: () => new Date(),
  };
}

/** Secret de la route interne, ou `null` s'il n'est pas configuré. */
export function workerSecret(): string | null {
  const env = readWorkerEnv();
  return env.ok ? env.value.workerSecret : null;
}
