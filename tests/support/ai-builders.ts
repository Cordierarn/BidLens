import type { EvaluationOutput, ExtractionOutput } from "@/lib/ai/schemas";
import type { CriteriaSnapshot, Segment } from "@/lib/ai/types";

/** Constructeurs de données fictives pour les tests du moteur d'analyse. */

export const emptyExtraction = (): ExtractionOutput => ({
  summary: [],
  requirements: [],
  deliverables: [],
  documents: [],
  dates: [],
  risks: [],
});

export function extraction(parts: Partial<ExtractionOutput>): ExtractionOutput {
  return { ...emptyExtraction(), ...parts };
}

type Requirement = ExtractionOutput["requirements"][number];
export const requirement = (
  overrides: Partial<Requirement> & Pick<Requirement, "quote" | "source_locator">,
): Requirement => ({
  title: overrides.title ?? overrides.quote.slice(0, 60),
  description: overrides.description ?? overrides.quote,
  category: "technical",
  obligation: "mandatory",
  confidence: "high",
  ...overrides,
});

type Risk = ExtractionOutput["risks"][number];
export const risk = (overrides: Partial<Risk> & Pick<Risk, "quote" | "source_locator">): Risk => ({
  category: "penalties",
  title: overrides.title ?? "Clause à examiner attentivement",
  explanation: overrides.explanation ?? overrides.quote,
  severity: "medium",
  trigger: overrides.quote,
  human_check: "Faire relire la clause par un responsable contractuel.",
  confidence: "high",
  ...overrides,
});

type DateItem = ExtractionOutput["dates"][number];
export const dateItem = (
  overrides: Partial<DateItem> & Pick<DateItem, "quote" | "source_locator" | "kind">,
): DateItem => ({
  label: overrides.label ?? "Jalon",
  original_value: overrides.original_value ?? overrides.quote,
  normalized_value: null,
  confidence: "high",
  ...overrides,
});

type SummaryItem = ExtractionOutput["summary"][number];
export const summaryItem = (
  overrides: Pick<SummaryItem, "field" | "value" | "quote" | "source_locator"> &
    Partial<SummaryItem>,
): SummaryItem => ({
  confidence: "high",
  ...overrides,
});

export const noEvaluation = (): EvaluationOutput => ({
  dimensions: [],
  blocker_candidates: [],
  strengths: [],
});

export const fullCriteria = (overrides: Partial<CriteriaSnapshot> = {}): CriteriaSnapshot => ({
  expertise: ["Automatisme industriel", "Supervision SCADA"],
  certifications: ["ISO 9001"],
  technologies: ["Siemens TIA Portal", "OPC UA"],
  excluded_sectors: ["Armement"],
  geographic_scope: "France métropolitaine",
  minimum_budget: 20_000,
  maximum_budget: 400_000,
  budget_currency: "EUR",
  capacity_notes: "Deux automaticiens disponibles.",
  minimum_lead_time_days: 15,
  ...overrides,
});

export const emptyCriteria = (): CriteriaSnapshot => ({
  expertise: [],
  certifications: [],
  technologies: [],
  excluded_sectors: [],
  geographic_scope: null,
  minimum_budget: null,
  maximum_budget: null,
  budget_currency: null,
  capacity_notes: null,
  minimum_lead_time_days: null,
});

export const pages = (...texts: string[]): Segment[] =>
  texts.map((text, index) => ({ number: index + 1, text }));
