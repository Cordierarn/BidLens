import { describe, expect, it } from "vitest";
import { isAccountExistsError, mapAuthError } from "@/lib/auth/errors";
import {
  fieldErrorsFrom,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
} from "@/lib/auth/schemas";
import {
  AppError,
  ConfigError,
  isErrorCode,
  toErrorCode,
  userMessage,
} from "@/lib/errors/app-error";
import { fr } from "@/lib/i18n/fr";

describe("mapAuthError", () => {
  it("traduit les codes Supabase connus en codes stables", () => {
    expect(mapAuthError({ code: "invalid_credentials", status: 400 })).toBe(
      "auth_invalid_credentials",
    );
    expect(mapAuthError({ code: "email_not_confirmed" })).toBe("auth_email_not_confirmed");
    expect(mapAuthError({ code: "weak_password" })).toBe("auth_weak_password");
    expect(mapAuthError({ code: "same_password" })).toBe("auth_same_password");
    expect(mapAuthError({ code: "over_email_send_rate_limit", status: 429 })).toBe(
      "auth_rate_limited",
    );
    expect(mapAuthError({ code: "otp_expired" })).toBe("auth_link_invalid");
    expect(mapAuthError({ code: "signup_disabled" })).toBe("auth_signup_disabled");
    // Codes observés sur le vrai projet Supabase (recette réelle).
    expect(mapAuthError({ code: "email_address_invalid", status: 400 })).toBe("auth_email_invalid");
    expect(mapAuthError({ code: "email_address_not_authorized" })).toBe(
      "auth_email_not_deliverable",
    );
  });

  it("se rabat sur le statut ou le type d'erreur", () => {
    expect(mapAuthError({ status: 429 })).toBe("auth_rate_limited");
    expect(mapAuthError({ name: "AuthRetryableFetchError", status: 0 })).toBe(
      "auth_service_unavailable",
    );
    expect(mapAuthError({ status: 503 })).toBe("auth_service_unavailable");
    expect(mapAuthError({ name: "AuthSessionMissingError" })).toBe("auth_session_missing");
  });

  it("renvoie un code générique pour tout le reste, sans jamais relayer le message technique", () => {
    const technical = { code: "unexpected_failure", message: "pq: connection refused 10.0.0.4" };
    const code = mapAuthError(technical);
    expect(code).toBe("unexpected");
    expect(userMessage(code)).not.toContain("10.0.0.4");
    expect(mapAuthError(null)).toBe("unexpected");
    expect(mapAuthError("boom")).toBe("unexpected");
  });

  it("identifie un compte existant sans le traduire en message visible", () => {
    expect(isAccountExistsError({ code: "user_already_exists" })).toBe(true);
    expect(isAccountExistsError({ code: "email_exists" })).toBe(true);
    expect(isAccountExistsError({ code: "invalid_credentials" })).toBe(false);
    expect(isAccountExistsError(null)).toBe(false);
  });
});

describe("catalogue d'erreurs", () => {
  it("fournit un message français non vide pour chaque code", () => {
    for (const [code, message] of Object.entries(fr.errors)) {
      expect(isErrorCode(code)).toBe(true);
      expect(message.length, code).toBeGreaterThan(10);
      expect(code).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
    }
  });

  it("renvoie le message générique pour un code inconnu ou absent", () => {
    expect(userMessage("code_inconnu")).toBe(fr.errors.unexpected);
    expect(userMessage(null)).toBe(fr.errors.unexpected);
    expect(userMessage("toString")).toBe(fr.errors.unexpected);
  });

  it("convertit toute erreur en code stable", () => {
    expect(toErrorCode(new AppError("auth_rate_limited"))).toBe("auth_rate_limited");
    expect(toErrorCode(new Error("détail technique"))).toBe("unexpected");
    expect(toErrorCode(undefined)).toBe("unexpected");
  });

  it("ConfigError ne mentionne que des noms de variables", () => {
    const error = new ConfigError([
      { variable: "SUPABASE_SECRET_KEY", problem: "missing", detail: "variable absente ou vide" },
    ]);
    expect(error.code).toBe("config_invalid");
    expect(error.message).toBe("config_invalid: SUPABASE_SECRET_KEY (missing)");
  });
});

describe("schémas d'authentification", () => {
  it("normalise l'adresse email", () => {
    const parsed = loginSchema.parse({ email: "  Contact@Exemple.TEST ", password: "x" });
    expect(parsed.email).toBe("contact@exemple.test");
  });

  it("rejette une adresse invalide ou absente avec un message français", () => {
    for (const email of ["pas-un-email", "", null, undefined]) {
      const result = forgotPasswordSchema.safeParse({ email });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(fieldErrorsFrom(result.error).email).toBe(fr.auth.validation.emailInvalid);
      }
    }
  });

  it("impose 12 à 72 caractères pour un nouveau mot de passe", () => {
    const attempt = (password: string) =>
      signupSchema.safeParse({ email: "a@exemple.test", password, companyName: "" });
    expect(attempt("court").success).toBe(false);
    expect(attempt("x".repeat(11)).success).toBe(false);
    expect(attempt("x".repeat(12)).success).toBe(true);
    expect(attempt("x".repeat(72)).success).toBe(true);
    expect(attempt("x".repeat(73)).success).toBe(false);
  });

  it("n'impose pas de longueur minimale à la connexion (comptes existants)", () => {
    expect(loginSchema.safeParse({ email: "a@exemple.test", password: "court" }).success).toBe(
      true,
    );
    expect(loginSchema.safeParse({ email: "a@exemple.test", password: "" }).success).toBe(false);
  });

  it("rend le nom de société facultatif et borné", () => {
    const base = { email: "a@exemple.test", password: "x".repeat(12) };
    expect(signupSchema.parse({ ...base, companyName: "   " }).companyName).toBeNull();
    expect(signupSchema.parse({ ...base, companyName: " Atelier Fictif " }).companyName).toBe(
      "Atelier Fictif",
    );
    expect(signupSchema.safeParse({ ...base, companyName: "x".repeat(201) }).success).toBe(false);
  });

  it("exige la confirmation identique du nouveau mot de passe", () => {
    const password = "x".repeat(12);
    expect(resetPasswordSchema.safeParse({ password, passwordConfirm: password }).success).toBe(
      true,
    );
    const mismatch = resetPasswordSchema.safeParse({ password, passwordConfirm: `${password}y` });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(fieldErrorsFrom(mismatch.error)).toEqual({
        passwordConfirm: fr.auth.validation.passwordMismatch,
      });
    }
  });
});
