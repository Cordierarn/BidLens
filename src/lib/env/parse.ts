/**
 * Validation des variables d'environnement — fonctions pures, sans accès à `process.env`.
 *
 * Règles :
 *   - aucune valeur par défaut pour un secret ou une URL de service ;
 *   - les valeurs d'exemple (« your-project », « <clé> »…) sont rejetées ;
 *   - une clé secrète placée dans une variable publique est rejetée ;
 *   - les messages ne contiennent jamais la valeur d'une variable.
 */

export type EnvIssue = {
  variable: string;
  problem: "missing" | "invalid";
  detail: string;
};

export type EnvResult<T> = { ok: true; value: T } | { ok: false; issues: EnvIssue[] };

type RawEnv = Record<string, string | undefined>;

export type PublicEnv = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  siteUrl: string;
};

export type ServerEnv = {
  supabaseSecretKey: string;
};

export type AnalysisEnv = {
  anthropicApiKey: string;
  /** Modèle utilisé en production. Aucun modèle par défaut : la variable est obligatoire. */
  anthropicModel: string;
  /** Modèle optionnel pour les évaluations de référence ; jamais requis en production. */
  anthropicEvalModel: string | null;
};

export type LimitsEnv = {
  maxUploadSizeMb: number;
  freeAnalysisLimit: number;
};

export type SupabaseKeyKind =
  "publishable" | "secret" | "legacy_anon" | "legacy_service_role" | "unknown";

const PLACEHOLDER_PATTERN = /[<>\s]|your[-_]|changeme|change-me|placeholder|xxxxx|\.\.\./i;
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function read(raw: RawEnv, name: string): string | undefined {
  const value = raw[name]?.trim();
  return value ? value : undefined;
}

function missing(variable: string): EnvIssue {
  return { variable, problem: "missing", detail: "variable absente ou vide" };
}

function invalid(variable: string, detail: string): EnvIssue {
  return { variable, problem: "invalid", detail };
}

export function looksLikePlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value);
}

function decodeJwtRole(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload: unknown = JSON.parse(atob(padded));
    if (typeof payload === "object" && payload !== null && "role" in payload) {
      const role = (payload as { role: unknown }).role;
      return typeof role === "string" ? role : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** Identifie le type d'une clé d'API Supabase sans jamais l'exposer. */
export function classifySupabaseKey(key: string): SupabaseKeyKind {
  if (key.startsWith("sb_publishable_")) return "publishable";
  if (key.startsWith("sb_secret_")) return "secret";
  const role = decodeJwtRole(key);
  if (role === "anon") return "legacy_anon";
  if (role === "service_role") return "legacy_service_role";
  return "unknown";
}

function parseServiceUrl(
  variable: string,
  value: string,
): { ok: true; origin: string } | { ok: false; issue: EnvIssue } {
  if (looksLikePlaceholder(value)) {
    return { ok: false, issue: invalid(variable, "valeur d'exemple non remplacée") };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, issue: invalid(variable, "URL invalide") };
  }
  const isLocal = LOCAL_HOSTNAMES.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    return {
      ok: false,
      issue: invalid(variable, "https requis (http accepté uniquement pour localhost)"),
    };
  }
  if (url.username || url.password) {
    return { ok: false, issue: invalid(variable, "l'URL ne doit pas contenir d'identifiants") };
  }
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    return {
      ok: false,
      issue: invalid(variable, "origine seule attendue, sans chemin ni paramètres"),
    };
  }
  return { ok: true, origin: url.origin };
}

export function parsePublicEnv(raw: RawEnv): EnvResult<PublicEnv> {
  const issues: EnvIssue[] = [];
  let supabaseUrl = "";
  let siteUrl = "";

  const rawSupabaseUrl = read(raw, "NEXT_PUBLIC_SUPABASE_URL");
  if (!rawSupabaseUrl) issues.push(missing("NEXT_PUBLIC_SUPABASE_URL"));
  else {
    const parsed = parseServiceUrl("NEXT_PUBLIC_SUPABASE_URL", rawSupabaseUrl);
    if (parsed.ok) supabaseUrl = parsed.origin;
    else issues.push(parsed.issue);
  }

  const publishableKey = read(raw, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if (!publishableKey) issues.push(missing("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"));
  else {
    const kind = classifySupabaseKey(publishableKey);
    if (kind === "secret" || kind === "legacy_service_role") {
      issues.push(
        invalid(
          "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
          "clé SECRÈTE détectée dans une variable publique : elle serait exposée au navigateur. " +
            "Utilisez la clé publishable (ou anon) et régénérez la clé secrète.",
        ),
      );
    } else if (kind === "unknown") {
      issues.push(
        invalid(
          "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
          "format non reconnu (clé publishable « sb_publishable_… » ou clé anon attendue)",
        ),
      );
    }
  }

  const rawSiteUrl = read(raw, "NEXT_PUBLIC_SITE_URL");
  if (!rawSiteUrl) issues.push(missing("NEXT_PUBLIC_SITE_URL"));
  else {
    const parsed = parseServiceUrl("NEXT_PUBLIC_SITE_URL", rawSiteUrl);
    if (parsed.ok) siteUrl = parsed.origin;
    else issues.push(parsed.issue);
  }

  if (issues.length > 0 || !publishableKey) return { ok: false, issues };
  return { ok: true, value: { supabaseUrl, supabasePublishableKey: publishableKey, siteUrl } };
}

export function parseServerEnv(raw: RawEnv): EnvResult<ServerEnv> {
  const secretKey = read(raw, "SUPABASE_SECRET_KEY");
  if (!secretKey) return { ok: false, issues: [missing("SUPABASE_SECRET_KEY")] };

  const kind = classifySupabaseKey(secretKey);
  if (kind === "publishable" || kind === "legacy_anon") {
    return {
      ok: false,
      issues: [
        invalid(
          "SUPABASE_SECRET_KEY",
          "clé publique détectée : la clé secrète (« sb_secret_… » ou service_role) est attendue",
        ),
      ],
    };
  }
  if (kind === "unknown") {
    return {
      ok: false,
      issues: [
        invalid(
          "SUPABASE_SECRET_KEY",
          "format non reconnu (clé secrète « sb_secret_… » ou clé service_role attendue)",
        ),
      ],
    };
  }
  return { ok: true, value: { supabaseSecretKey: secretKey } };
}

const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{1,127}$/;

function parseModelId(variable: string, value: string): EnvIssue | null {
  if (looksLikePlaceholder(value)) return invalid(variable, "valeur d'exemple non remplacée");
  if (!MODEL_ID_PATTERN.test(value)) return invalid(variable, "identifiant de modèle mal formé");
  return null;
}

/**
 * Configuration requise pour lancer une analyse. Le contrôle porte sur la forme ; l'existence
 * réelle du modèle dans le compte API sera vérifiée auprès de l'API en Phase 3.
 */
export function parseAnalysisEnv(raw: RawEnv): EnvResult<AnalysisEnv> {
  const issues: EnvIssue[] = [];

  const apiKey = read(raw, "ANTHROPIC_API_KEY");
  if (!apiKey) issues.push(missing("ANTHROPIC_API_KEY"));
  else if (looksLikePlaceholder(apiKey) || apiKey.length < 20) {
    issues.push(invalid("ANTHROPIC_API_KEY", "valeur d'exemple ou clé mal formée"));
  }

  const model = read(raw, "ANTHROPIC_MODEL");
  if (!model) issues.push(missing("ANTHROPIC_MODEL"));
  else {
    const issue = parseModelId("ANTHROPIC_MODEL", model);
    if (issue) issues.push(issue);
  }

  const evalModel = read(raw, "ANTHROPIC_EVAL_MODEL");
  if (evalModel) {
    const issue = parseModelId("ANTHROPIC_EVAL_MODEL", evalModel);
    if (issue) issues.push(issue);
  }

  if (issues.length > 0 || !apiKey || !model) return { ok: false, issues };
  return {
    ok: true,
    value: {
      anthropicApiKey: apiKey,
      anthropicModel: model,
      anthropicEvalModel: evalModel ?? null,
    },
  };
}

function parseBoundedInteger(
  raw: RawEnv,
  variable: string,
  fallback: number,
  min: number,
  max: number,
): { value: number; issue: EnvIssue | null } {
  const text = read(raw, variable);
  if (text === undefined) return { value: fallback, issue: null };
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < min || value > max) {
    return {
      value: fallback,
      issue: invalid(variable, `entier attendu entre ${min} et ${max}`),
    };
  }
  return { value, issue: null };
}

/** Plafond technique absolu, identique à la contrainte SQL sur analyses.file_size_bytes. */
export const HARD_MAX_UPLOAD_SIZE_MB = 50;

export function parseLimitsEnv(raw: RawEnv): EnvResult<LimitsEnv> {
  const upload = parseBoundedInteger(raw, "MAX_UPLOAD_SIZE_MB", 20, 1, HARD_MAX_UPLOAD_SIZE_MB);
  const free = parseBoundedInteger(raw, "FREE_ANALYSIS_LIMIT", 3, 0, 1000);
  const issues = [upload.issue, free.issue].filter((issue): issue is EnvIssue => issue !== null);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { maxUploadSizeMb: upload.value, freeAnalysisLimit: free.value } };
}

export type AiMode = "anthropic" | "simulated";

/**
 * Mode du moteur d'analyse. `anthropic` (défaut) : modèle réel. `simulated` : client de
 * développement sans modèle, refusé en production par le code appelant.
 */
export function parseAiModeEnv(raw: RawEnv): EnvResult<AiMode> {
  const value = read(raw, "BIDLENS_AI_MODE");
  if (value === undefined || value === "anthropic") return { ok: true, value: "anthropic" };
  if (value === "simulated") return { ok: true, value: "simulated" };
  return {
    ok: false,
    issues: [invalid("BIDLENS_AI_MODE", "valeurs acceptées : anthropic, simulated")],
  };
}

/** Secret partagé protégeant la route interne de traitement des analyses. */
export function parseWorkerEnv(raw: RawEnv): EnvResult<{ workerSecret: string }> {
  const secret = read(raw, "WORKER_SECRET");
  if (!secret) return { ok: false, issues: [missing("WORKER_SECRET")] };
  if (looksLikePlaceholder(secret) || secret.length < 32) {
    return {
      ok: false,
      issues: [invalid("WORKER_SECRET", "au moins 32 caractères aléatoires, sans espace")],
    };
  }
  return { ok: true, value: { workerSecret: secret } };
}
