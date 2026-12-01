/**
 * Journalisation structurée minimale.
 *
 * Règle de confidentialité : on ne journalise que des métadonnées techniques (identifiants,
 * codes, durées, compteurs). Jamais de contenu de document, d'extrait, de nom de fichier
 * d'origine, d'adresse email ni de secret. Les chaînes sont tronquées par sécurité.
 */

import { isProduction } from "@/lib/env/runtime";

type LogValue = string | number | boolean | null | undefined;
export type LogMeta = Record<string, LogValue>;

const MAX_STRING_LENGTH = 200;

const EMAIL_PATTERN = /[^\s"'<>@]+@[^\s"'<>@]+\.[^\s"'<>@]+/g;

/** Tronque et masque toute adresse email : certains services les citent dans leurs erreurs. */
function truncate(value: string): string {
  const masked = value.replace(EMAIL_PATTERN, "<email>");
  return masked.length > MAX_STRING_LENGTH ? `${masked.slice(0, MAX_STRING_LENGTH)}…` : masked;
}

/** Réduit une erreur à des champs non sensibles. Le message n'est conservé qu'hors production. */
export function describeError(error: unknown, includeMessage: boolean): LogMeta {
  if (typeof error !== "object" || error === null) return { errorType: typeof error };
  const record = error as Record<string, unknown>;
  const meta: LogMeta = {
    errorName: typeof record.name === "string" ? truncate(record.name) : "Error",
  };
  if (typeof record.code === "string") meta.errorCode = truncate(record.code);
  if (typeof record.status === "number") meta.errorStatus = record.status;
  if (includeMessage && typeof record.message === "string") {
    meta.errorMessage = truncate(record.message);
  }
  // Code de l'erreur d'origine (par exemple un code PostgreSQL) : utile au diagnostic et sans
  // donnée. Son message et ses détails, qui peuvent citer des valeurs, ne sont pas journalisés.
  const cause = record.cause;
  if (typeof cause === "object" && cause !== null) {
    const code = (cause as Record<string, unknown>).code;
    if (typeof code === "string") meta.causeCode = truncate(code);
  }
  return meta;
}

export function sanitizeMeta(meta: LogMeta): LogMeta {
  const clean: LogMeta = {};
  for (const [key, value] of Object.entries(meta)) {
    clean[key] = typeof value === "string" ? truncate(value) : value;
  }
  return clean;
}

function write(level: "info" | "warn" | "error", event: string, meta: LogMeta, error?: unknown) {
  const includeMessage = !isProduction();
  const entry = {
    level,
    event,
    time: new Date().toISOString(),
    ...sanitizeMeta(meta),
    ...(error === undefined ? {} : describeError(error, includeMessage)),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const logger = {
  info: (event: string, meta: LogMeta = {}) => write("info", event, meta),
  warn: (event: string, meta: LogMeta = {}, error?: unknown) => write("warn", event, meta, error),
  error: (event: string, meta: LogMeta = {}, error?: unknown) => write("error", event, meta, error),
};
