import { z } from "zod";
import {
  BLOCKER_TYPES,
  CRITERIA_KEYS,
  MODEL_DIMENSIONS,
  type BlockerType,
} from "@/lib/config/scoring";

/**
 * Schémas des sorties du modèle (une par type d'appel).
 *
 * Ils sont transmis à l'API comme format de sortie structuré, puis revalidés ici. Les bornes
 * (longueurs, tailles de listes) sont contrôlées côté application : une sortie qui les dépasse
 * est rejetée, jamais corrigée en silence.
 *
 * Aucun de ces schémas ne contient d'identifiant de fait, de statut de vérification, de score
 * global ni de verdict : ces éléments sont produits par BidLens, pas par le modèle.
 */

export const CONFIDENCE_VALUES = ["low", "medium", "high"] as const;
export const Confidence = z.enum(CONFIDENCE_VALUES);
export type ConfidenceValue = z.infer<typeof Confidence>;

export const SUMMARY_FIELDS = [
  "issuer",
  "subject",
  "context",
  "service_nature",
  "scope",
  "location",
  "budget",
  "currency",
  "submission_deadline",
  "project_duration",
  "start_date",
  "technologies",
  "constraints",
] as const;
export type SummaryField = (typeof SUMMARY_FIELDS)[number];

export const REQUIREMENT_CATEGORIES = [
  "technical",
  "administrative",
  "contractual",
  "financial",
  "security",
  "cybersecurity",
  "quality",
  "environment",
  "certification",
  "resources",
  "experience",
  "references",
  "planning",
  "support",
  "maintenance",
  "other",
] as const;

export const OBLIGATIONS = ["mandatory", "recommended", "ambiguous", "undetermined"] as const;

export const DATE_KINDS = [
  "questions_deadline",
  "site_visit",
  "submission_deadline",
  "oral_presentation",
  "notification",
  "contract_signature",
  "start",
  "fat",
  "sat",
  "acceptance",
  "delivery",
  "maintenance",
  "other",
] as const;

export const RISK_CATEGORIES = [
  "contractual",
  "penalties",
  "liability",
  "intellectual_property",
  "confidentiality",
  "cybersecurity",
  "personal_data",
  "schedule",
  "payment",
  "performance_commitment",
  "warranty",
  "maintenance",
  "reversibility",
  "third_party_dependency",
  "resource_constraint",
  "technical_uncertainty",
  "other",
] as const;

export const SEVERITIES = ["low", "medium", "high"] as const;

const title = z.string().min(1).max(240);
const text = z.string().min(1).max(2000);
const shortText = z.string().min(1).max(600);
const quote = z.string().min(1).max(600);
const locator = z.number().int().min(1).max(5000);

/** Tout fait issu du document porte son repère, un extrait littéral et une confiance bornée. */
const sourced = { source_locator: locator, quote, confidence: Confidence };

export const ExtractionOutput = z.object({
  summary: z
    .array(z.object({ field: z.enum(SUMMARY_FIELDS), value: shortText, ...sourced }))
    .max(40),
  requirements: z
    .array(
      z.object({
        title,
        description: text,
        category: z.enum(REQUIREMENT_CATEGORIES),
        obligation: z.enum(OBLIGATIONS),
        ...sourced,
      }),
    )
    .max(200),
  deliverables: z
    .array(
      z.object({
        title,
        description: text,
        format: shortText.nullable(),
        due: shortText.nullable(),
        owner: shortText.nullable(),
        frequency: shortText.nullable(),
        ...sourced,
      }),
    )
    .max(100),
  documents: z
    .array(
      z.object({
        title,
        description: text,
        /** `explicit` : demandé par le document (preuve exigée). `inferred` : déduction du modèle. */
        basis: z.enum(["explicit", "inferred"]),
        source_locator: locator.nullable(),
        quote: quote.nullable(),
        rationale: shortText.nullable(),
        confidence: Confidence,
      }),
    )
    .max(100),
  dates: z
    .array(
      z.object({
        kind: z.enum(DATE_KINDS),
        label: title,
        original_value: shortText,
        /** AAAA-MM-JJ uniquement si jour, mois et année figurent dans le document ; sinon null. */
        normalized_value: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
        ...sourced,
      }),
    )
    .max(100),
  risks: z
    .array(
      z.object({
        category: z.enum(RISK_CATEGORIES),
        title,
        explanation: text,
        severity: z.enum(SEVERITIES),
        trigger: shortText,
        human_check: shortText,
        ...sourced,
      }),
    )
    .max(100),
});
export type ExtractionOutput = z.infer<typeof ExtractionOutput>;

const factId = z.string().regex(/^[A-Z]{3}-\d{3}$/);

export const ConsolidationOutput = z.object({
  contradictions: z
    .array(
      z.object({
        fact_ids: z.array(factId).length(2),
        nature: shortText,
        explanation: text,
        severity: z.enum(SEVERITIES),
        confidence: Confidence,
        question: shortText,
      }),
    )
    .max(40),
  missing_information: z
    .array(z.object({ topic: title, why_it_matters: shortText, critical: z.boolean() }))
    .max(40),
});
export type ConsolidationOutput = z.infer<typeof ConsolidationOutput>;

export const EVALUATION_LEVELS = [
  "strong",
  "good",
  "partial",
  "weak",
  "none",
  "not_assessable",
] as const;
export const BLOCKER_TYPE_VALUES = Object.keys(BLOCKER_TYPES) as [BlockerType, ...BlockerType[]];

export const EvaluationOutput = z.object({
  dimensions: z
    .array(
      z.object({
        dimension: z.enum(MODEL_DIMENSIONS),
        level: z.enum(EVALUATION_LEVELS),
        justification: text,
        fact_ids: z.array(factId).max(30),
        criteria_used: z.array(z.enum(CRITERIA_KEYS)).max(9),
        missing_information: z.array(shortText).max(10),
        confidence: Confidence,
      }),
    )
    .max(MODEL_DIMENSIONS.length),
  blocker_candidates: z
    .array(
      z.object({
        type: z.enum(BLOCKER_TYPE_VALUES),
        fact_id: factId,
        criterion: z.enum(CRITERIA_KEYS),
        /** Valeur du critère de l'entreprise, recopiée telle qu'elle a été fournie. */
        criterion_value: shortText,
        /** Ce que le document exige (par exemple le nom exact de la certification). */
        required_value: shortText,
        explanation: text,
      }),
    )
    .max(20),
  strengths: z
    .array(
      z.object({
        title,
        explanation: text,
        fact_ids: z.array(factId).max(20),
        criteria_used: z.array(z.enum(CRITERIA_KEYS)).max(9),
      }),
    )
    .max(20),
});
export type EvaluationOutput = z.infer<typeof EvaluationOutput>;

export const QUESTION_PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export const QUESTION_ORIGINS = [
  "missing_information",
  "contradiction",
  "ambiguity",
  "responsibility",
  "dependency",
  "planning",
  "data",
  "integration",
  "success_criteria",
  "technical_constraint",
  "contractual",
] as const;

export const PLAN_SECTIONS = [
  "understanding",
  "objectives",
  "scope",
  "proposed_solution",
  "architecture",
  "methodology",
  "planning",
  "governance",
  "cybersecurity",
  "quality",
  "risk_management",
  "fat_sat",
  "maintenance",
  "support",
  "references",
  "assumptions",
  "exclusions",
  "commercial_offer",
] as const;

export const SynthesisOutput = z.object({
  headline: z.string().min(1).max(600),
  verdict_explanation: z.string().min(1).max(1200),
  questions: z
    .array(
      z.object({
        priority: z.enum(QUESTION_PRIORITIES),
        question: shortText,
        rationale: shortText,
        origin: z.enum(QUESTION_ORIGINS),
        fact_ids: z.array(factId).max(10),
      }),
    )
    .max(40),
  response_plan: z
    .array(
      z.object({
        section: z.enum(PLAN_SECTIONS),
        title,
        objective: shortText,
        key_points: z.array(shortText).min(1).max(12),
        requirement_ids: z.array(factId).max(40),
        internal_inputs_needed: z.array(shortText).max(12),
      }),
    )
    .max(PLAN_SECTIONS.length),
});
export type SynthesisOutput = z.infer<typeof SynthesisOutput>;
