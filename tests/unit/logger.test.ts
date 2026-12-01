import { afterEach, describe, expect, it, vi } from "vitest";
import { describeError, logger, sanitizeMeta } from "@/lib/logger";

afterEach(() => vi.restoreAllMocks());

describe("journalisation", () => {
  it("tronque les chaînes longues pour éviter toute fuite de contenu", () => {
    const meta = sanitizeMeta({ note: "x".repeat(5000), count: 3, flag: true });
    expect(String(meta.note).length).toBe(201);
    expect(meta.count).toBe(3);
    expect(meta.flag).toBe(true);
  });

  it("réduit une erreur à son nom, son code et son statut", () => {
    const error = Object.assign(new Error("détail sensible: contenu du document"), {
      code: "invalid_credentials",
      status: 400,
      stack: "trace",
    });
    expect(describeError(error, false)).toEqual({
      errorName: "Error",
      errorCode: "invalid_credentials",
      errorStatus: 400,
    });
  });

  it("ne retient de l'erreur d'origine que son code, jamais son message ni ses détails", () => {
    const cause = {
      code: "23514",
      message: "violates check constraint",
      details: "Failing row contains (contenu du document)",
    };
    const error = new Error("queue_error:finalize_analysis_job", { cause });
    expect(describeError(error, false)).toEqual({ errorName: "Error", causeCode: "23514" });
    expect(JSON.stringify(describeError(error, true))).not.toContain("contenu du document");
  });

  it("masque les adresses email citées dans un message d'erreur", () => {
    const error = new Error('Email address "marie@atelier-fictif.test" is invalid');
    expect(describeError(error, true).errorMessage).toBe('Email address "<email>" is invalid');
    expect(sanitizeMeta({ note: "contact: a.b@exemple.test" }).note).toBe("contact: <email>");
  });

  it("n'inclut le message d'erreur que hors production", () => {
    const withMessage = describeError(new Error("message de développement"), true);
    expect(withMessage.errorMessage).toBe("message de développement");
    expect(describeError("texte brut", true)).toEqual({ errorType: "string" });
  });

  it("émet une ligne JSON avec niveau, événement et horodatage UTC", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    logger.warn("auth_action_failed", { action: "sign_in" }, { name: "AuthApiError", status: 500 });
    expect(spy).toHaveBeenCalledOnce();
    const entry = JSON.parse(String(spy.mock.calls[0]?.[0]));
    expect(entry).toMatchObject({
      level: "warn",
      event: "auth_action_failed",
      action: "sign_in",
      errorName: "AuthApiError",
      errorStatus: 500,
    });
    expect(entry.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
