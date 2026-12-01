import type { EnvIssue } from "@/lib/env/parse";
import { fr } from "@/lib/i18n/fr";

/**
 * Codes d'erreur stables. Le code est ce qui est stocké et journalisé ; le message affiché à
 * l'utilisateur est toujours tiré du catalogue (`fr.errors`), jamais d'une erreur technique.
 */
export type ErrorCode = keyof typeof fr.errors;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && Object.hasOwn(fr.errors, value);
}

/** Message destiné à l'utilisateur pour un code d'erreur (inconnu => message générique). */
export function userMessage(code: string | null | undefined): string {
  return isErrorCode(code) ? fr.errors[code] : fr.errors.unexpected;
}

export class AppError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "AppError";
    this.code = code;
  }
}

/** Configuration absente ou invalide. Ne contient que des noms de variables, jamais de valeurs. */
export class ConfigError extends AppError {
  readonly issues: readonly EnvIssue[];

  constructor(issues: readonly EnvIssue[]) {
    super("config_invalid");
    this.name = "ConfigError";
    this.issues = issues;
    this.message = `config_invalid: ${issues.map((i) => `${i.variable} (${i.problem})`).join(", ")}`;
  }
}

export function toErrorCode(error: unknown): ErrorCode {
  return error instanceof AppError ? error.code : "unexpected";
}
