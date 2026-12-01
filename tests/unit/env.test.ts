import { describe, expect, it } from "vitest";
import {
  classifySupabaseKey,
  parseAiModeEnv,
  parseAnalysisEnv,
  parseLimitsEnv,
  parsePublicEnv,
  parseServerEnv,
  parseWorkerEnv,
  type EnvResult,
} from "@/lib/env/parse";

// Jetons construits à l'exécution, uniquement pour les tests : ce ne sont pas des clés réelles
// (signature factice) et ils ne figurent dans aucun fichier d'environnement.
const b64url = (value: string) => Buffer.from(value).toString("base64url");
const fakeLegacyKey = (role: string) =>
  `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url(JSON.stringify({ role, iss: "test" }))}.signature-de-test`;

const PUBLISHABLE = "sb_publishable_cle-de-test-unitaire";
const SECRET = "sb_secret_cle-de-test-unitaire";

const validPublic = {
  NEXT_PUBLIC_SUPABASE_URL: "https://projet-de-test.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
};

function issuesOf<T>(result: EnvResult<T>) {
  if (result.ok) throw new Error("un échec de validation était attendu");
  return result.issues;
}

describe("classifySupabaseKey", () => {
  it("reconnaît les formats de clé", () => {
    expect(classifySupabaseKey(PUBLISHABLE)).toBe("publishable");
    expect(classifySupabaseKey(SECRET)).toBe("secret");
    expect(classifySupabaseKey(fakeLegacyKey("anon"))).toBe("legacy_anon");
    expect(classifySupabaseKey(fakeLegacyKey("service_role"))).toBe("legacy_service_role");
    expect(classifySupabaseKey("n-importe-quoi")).toBe("unknown");
    expect(classifySupabaseKey("a.b.c")).toBe("unknown");
  });
});

describe("parsePublicEnv", () => {
  it("accepte une configuration valide et normalise les URL", () => {
    const result = parsePublicEnv({
      ...validPublic,
      NEXT_PUBLIC_SUPABASE_URL: "https://projet-de-test.supabase.co/",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        supabaseUrl: "https://projet-de-test.supabase.co",
        supabasePublishableKey: PUBLISHABLE,
        siteUrl: "http://localhost:3000",
      },
    });
  });

  it("accepte une clé anon historique", () => {
    const result = parsePublicEnv({
      ...validPublic,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fakeLegacyKey("anon"),
    });
    expect(result.ok).toBe(true);
  });

  it("signale chaque variable absente, y compris vide ou composée d'espaces", () => {
    const issues = issuesOf(
      parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SITE_URL: "   " }),
    );
    expect(issues.map((i) => [i.variable, i.problem])).toEqual([
      ["NEXT_PUBLIC_SUPABASE_URL", "missing"],
      ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "missing"],
      ["NEXT_PUBLIC_SITE_URL", "missing"],
    ]);
  });

  it("rejette une clé SECRÈTE placée dans la variable publique", () => {
    for (const key of [SECRET, fakeLegacyKey("service_role")]) {
      const issues = issuesOf(
        parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key }),
      );
      expect(issues).toHaveLength(1);
      expect(issues[0]?.variable).toBe("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
      expect(issues[0]?.detail).toMatch(/SECRÈTE/);
    }
  });

  it("rejette les valeurs d'exemple et les formats inconnus", () => {
    expect(
      issuesOf(
        parsePublicEnv({
          ...validPublic,
          NEXT_PUBLIC_SUPABASE_URL: "https://your-project.supabase.co",
        }),
      )[0]?.problem,
    ).toBe("invalid");
    expect(
      issuesOf(
        parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "<votre-clé>" }),
      )[0]?.problem,
    ).toBe("invalid");
    expect(
      issuesOf(
        parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "abc123" }),
      )[0]?.problem,
    ).toBe("invalid");
  });

  it("exige https hors localhost et refuse chemin, identifiants ou paramètres", () => {
    const invalidUrls = [
      "http://projet-de-test.supabase.co",
      "ftp://localhost",
      "https://user:secret@projet-de-test.supabase.co",
      "https://projet-de-test.supabase.co/rest/v1",
      "https://projet-de-test.supabase.co/?a=1",
      "pas une url",
    ];
    for (const url of invalidUrls) {
      const result = parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_URL: url });
      expect(result.ok, url).toBe(false);
    }
    expect(
      parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }).ok,
    ).toBe(true);
  });

  it("ne reproduit jamais la valeur d'une variable dans les messages", () => {
    const secretLooking = fakeLegacyKey("service_role");
    const issues = issuesOf(
      parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secretLooking }),
    );
    expect(JSON.stringify(issues)).not.toContain(secretLooking);
  });
});

describe("parseServerEnv", () => {
  it("accepte une clé secrète (nouveau format ou service_role)", () => {
    expect(parseServerEnv({ SUPABASE_SECRET_KEY: SECRET }).ok).toBe(true);
    expect(parseServerEnv({ SUPABASE_SECRET_KEY: fakeLegacyKey("service_role") }).ok).toBe(true);
  });

  it("rejette l'absence, une clé publique ou un format inconnu", () => {
    expect(issuesOf(parseServerEnv({}))[0]?.problem).toBe("missing");
    expect(issuesOf(parseServerEnv({ SUPABASE_SECRET_KEY: PUBLISHABLE }))[0]?.problem).toBe(
      "invalid",
    );
    expect(
      issuesOf(parseServerEnv({ SUPABASE_SECRET_KEY: fakeLegacyKey("anon") }))[0]?.problem,
    ).toBe("invalid");
    expect(issuesOf(parseServerEnv({ SUPABASE_SECRET_KEY: "changeme" }))[0]?.problem).toBe(
      "invalid",
    );
  });
});

describe("parseAnalysisEnv", () => {
  const apiKey = "cle-api-de-test-unitaire-0001";

  it("refuse toute analyse sans modèle : il n'existe aucun modèle par défaut", () => {
    const issues = issuesOf(parseAnalysisEnv({ ANTHROPIC_API_KEY: apiKey }));
    expect(issues).toEqual([
      expect.objectContaining({ variable: "ANTHROPIC_MODEL", problem: "missing" }),
    ]);
  });

  it("refuse toute analyse sans clé API", () => {
    const issues = issuesOf(parseAnalysisEnv({ ANTHROPIC_MODEL: "modele-de-test" }));
    expect(issues[0]).toMatchObject({ variable: "ANTHROPIC_API_KEY", problem: "missing" });
  });

  it("refuse un identifiant de modèle mal formé ou d'exemple", () => {
    for (const model of ["mon modèle", "<modele>", "your-model-id", "x", "modele;rm -rf"]) {
      const result = parseAnalysisEnv({ ANTHROPIC_API_KEY: apiKey, ANTHROPIC_MODEL: model });
      expect(result.ok, model).toBe(false);
    }
  });

  it("accepte une configuration complète ; le modèle d'évaluation reste facultatif", () => {
    expect(
      parseAnalysisEnv({ ANTHROPIC_API_KEY: apiKey, ANTHROPIC_MODEL: "modele-de-test-1" }),
    ).toEqual({
      ok: true,
      value: {
        anthropicApiKey: apiKey,
        anthropicModel: "modele-de-test-1",
        anthropicEvalModel: null,
      },
    });
    const withEval = parseAnalysisEnv({
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_MODEL: "modele-de-test-1",
      ANTHROPIC_EVAL_MODEL: "modele-de-reference-1",
    });
    expect(withEval.ok && withEval.value.anthropicEvalModel).toBe("modele-de-reference-1");
  });

  it("refuse un modèle d'évaluation mal formé", () => {
    const result = parseAnalysisEnv({
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_MODEL: "modele-de-test-1",
      ANTHROPIC_EVAL_MODEL: "<à définir>",
    });
    expect(result.ok).toBe(false);
  });
});

describe("parseLimitsEnv", () => {
  it("applique les valeurs par défaut validées : 20 Mo et 3 analyses gratuites", () => {
    expect(parseLimitsEnv({})).toEqual({
      ok: true,
      value: { maxUploadSizeMb: 20, freeAnalysisLimit: 3 },
    });
  });

  it("accepte des surcharges dans les bornes", () => {
    expect(parseLimitsEnv({ MAX_UPLOAD_SIZE_MB: "10", FREE_ANALYSIS_LIMIT: "0" })).toEqual({
      ok: true,
      value: { maxUploadSizeMb: 10, freeAnalysisLimit: 0 },
    });
  });

  it("rejette les valeurs hors bornes ou non entières au lieu de les ignorer", () => {
    for (const value of ["0", "51", "-1", "12.5", "vingt", "1e2"]) {
      expect(parseLimitsEnv({ MAX_UPLOAD_SIZE_MB: value }).ok, value).toBe(false);
    }
    expect(parseLimitsEnv({ FREE_ANALYSIS_LIMIT: "1001" }).ok).toBe(false);
  });
});

describe("mode du moteur d'analyse et secret de la route interne", () => {
  it("utilise le vrai modèle par défaut : le mode simulé doit être demandé explicitement", () => {
    expect(parseAiModeEnv({})).toEqual({ ok: true, value: "anthropic" });
    expect(parseAiModeEnv({ BIDLENS_AI_MODE: "anthropic" })).toEqual({
      ok: true,
      value: "anthropic",
    });
    expect(parseAiModeEnv({ BIDLENS_AI_MODE: "simulated" })).toEqual({
      ok: true,
      value: "simulated",
    });
  });

  it("refuse toute autre valeur de mode plutôt que de retomber sur une valeur par défaut", () => {
    expect(issuesOf(parseAiModeEnv({ BIDLENS_AI_MODE: "mock" }))[0]?.variable).toBe(
      "BIDLENS_AI_MODE",
    );
    expect(issuesOf(parseAiModeEnv({ BIDLENS_AI_MODE: "SIMULATED" }))[0]?.problem).toBe("invalid");
  });

  it("exige un secret de traitement long, sans valeur d'exemple", () => {
    expect(issuesOf(parseWorkerEnv({}))[0]).toMatchObject({
      variable: "WORKER_SECRET",
      problem: "missing",
    });
    expect(issuesOf(parseWorkerEnv({ WORKER_SECRET: "trop-court" }))[0]?.problem).toBe("invalid");
    expect(
      issuesOf(parseWorkerEnv({ WORKER_SECRET: "changeme-changeme-changeme-changeme" }))[0]
        ?.problem,
    ).toBe("invalid");
    const secret = Buffer.from("secret-de-test-unitaire-suffisamment-long").toString("base64url");
    expect(parseWorkerEnv({ WORKER_SECRET: secret })).toEqual({
      ok: true,
      value: { workerSecret: secret },
    });
  });
});
