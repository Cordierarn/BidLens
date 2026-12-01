/**
 * Dates : stockées en UTC, affichées dans un format français non ambigu (mois en toutes
 * lettres), dans le fuseau de référence de l'application.
 */
export const DISPLAY_TIME_ZONE = "Europe/Paris";

const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

const timeFormatter = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: DISPLAY_TIME_ZONE,
});

function toDate(value: Date | string): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Exemple : « 3 février 2027 ». */
export function formatDateFr(value: Date | string): string {
  const date = toDate(value);
  return date ? dateFormatter.format(date) : "Date inconnue";
}

/** Exemple : « 3 février 2027 à 14:05 (heure de Paris) ». */
export function formatDateTimeFr(value: Date | string): string {
  const date = toDate(value);
  if (!date) return "Date inconnue";
  return `${dateFormatter.format(date)} à ${timeFormatter.format(date)} (heure de Paris)`;
}

/** Horodatage UTC ISO 8601 pour le stockage et l'attribut `dateTime` des balises <time>. */
export function toUtcIso(value: Date | string): string | null {
  return toDate(value)?.toISOString() ?? null;
}
