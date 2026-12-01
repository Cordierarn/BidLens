import { z } from "zod";
import { fr } from "@/lib/i18n/fr";

const v = fr.criteria.validation;

/** Transforme une zone de texte (une valeur par ligne, ou séparées par des virgules) en liste. */
export function parseList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value.split(/[\n;,]+/)) {
    const item = raw.replace(/\s+/g, " ").trim();
    const key = item.toLowerCase();
    if (item && !seen.has(key)) {
      seen.add(key);
      items.push(item);
    }
  }
  return items;
}

const list = (maxItems: number) =>
  z.preprocess(
    parseList,
    z.array(z.string().max(120, v.itemTooLong)).max(maxItems, v.tooManyItems),
  );

const optionalText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null),
    z.string().max(max, v.textTooLong).nullable(),
  );

const optionalNumber = (message: string, max: number, integer = false) =>
  z.preprocess(
    (value) => {
      if (typeof value !== "string" || value.trim() === "") return null;
      const number = Number(value.replace(/\s/g, "").replace(",", "."));
      return Number.isFinite(number) ? number : Number.NaN;
    },
    (integer ? z.number({ error: message }).int(message) : z.number({ error: message }))
      .min(0, message)
      .max(max, message)
      .nullable(),
  );

/** Mêmes bornes que les contraintes de la table `company_criteria`. */
export const criteriaSchema = z
  .object({
    expertise: list(50),
    certifications: list(50),
    technologies: list(100),
    excluded_sectors: list(50),
    geographic_scope: optionalText(500),
    minimum_budget: optionalNumber(v.invalidNumber, 999_999_999_999),
    maximum_budget: optionalNumber(v.invalidNumber, 999_999_999_999),
    capacity_notes: optionalText(2000),
    minimum_lead_time_days: optionalNumber(v.invalidDays, 3650, true),
  })
  .refine(
    (data) =>
      data.minimum_budget === null ||
      data.maximum_budget === null ||
      data.minimum_budget <= data.maximum_budget,
    { path: ["maximum_budget"], message: v.budgetRange },
  );

export type CriteriaInput = z.infer<typeof criteriaSchema>;
