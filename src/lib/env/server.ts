import "server-only";
import { ConfigError } from "@/lib/errors/app-error";
import {
  parseAiModeEnv,
  parseAnalysisEnv,
  parseWorkerEnv,
  type AiMode,
  parseLimitsEnv,
  parseServerEnv,
  type AnalysisEnv,
  type EnvIssue,
  type EnvResult,
  type LimitsEnv,
  type ServerEnv,
} from "./parse";
import { readPublicEnv } from "./public";

export { isProduction } from "./runtime";

export function readServerEnv(): EnvResult<ServerEnv> {
  const result = parseServerEnv({ SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY });
  if (!result.ok) return result;

  // Garde-fou : la clé secrète ne doit jamais être aussi la clé publique.
  if (result.value.supabaseSecretKey === process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()) {
    const issue: EnvIssue = {
      variable: "SUPABASE_SECRET_KEY",
      problem: "invalid",
      detail: "identique à NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    };
    return { ok: false, issues: [issue] };
  }
  return result;
}

/** Clé secrète Supabase — réservée au client administrateur côté serveur. */
export function requireServerEnv(): ServerEnv {
  const result = readServerEnv();
  if (!result.ok) throw new ConfigError(result.issues);
  return result.value;
}

export function readAnalysisEnv(): EnvResult<AnalysisEnv> {
  return parseAnalysisEnv({
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL,
    ANTHROPIC_EVAL_MODEL: process.env.ANTHROPIC_EVAL_MODEL,
  });
}

/**
 * À appeler avant tout lancement d'analyse : lève une ConfigError si la clé ou le modèle est
 * absent ou mal formé. Il n'existe volontairement aucun modèle par défaut.
 */
export function requireAnalysisEnv(): AnalysisEnv {
  const result = readAnalysisEnv();
  if (!result.ok) throw new ConfigError(result.issues);
  return result.value;
}

export function readLimitsEnv(): EnvResult<LimitsEnv> {
  return parseLimitsEnv({
    MAX_UPLOAD_SIZE_MB: process.env.MAX_UPLOAD_SIZE_MB,
    FREE_ANALYSIS_LIMIT: process.env.FREE_ANALYSIS_LIMIT,
  });
}

export function requireLimitsEnv(): LimitsEnv {
  const result = readLimitsEnv();
  if (!result.ok) throw new ConfigError(result.issues);
  return result.value;
}

/** Synthèse des problèmes de configuration bloquants pour l'authentification. */
export function readCoreConfigIssues(): EnvIssue[] {
  const publicEnv = readPublicEnv();
  return publicEnv.ok ? [] : publicEnv.issues;
}

export function readAiMode(): EnvResult<AiMode> {
  return parseAiModeEnv({ BIDLENS_AI_MODE: process.env.BIDLENS_AI_MODE });
}

export function readWorkerEnv(): EnvResult<{ workerSecret: string }> {
  return parseWorkerEnv({ WORKER_SECRET: process.env.WORKER_SECRET });
}
