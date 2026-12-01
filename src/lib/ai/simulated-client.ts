import "server-only";
import { isProduction } from "@/lib/env/runtime";
import type { SummaryEntry } from "./consolidate";
import { ZERO_USAGE } from "./cost";
import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./llm";
import type {
  ConsolidationOutput,
  EvaluationOutput,
  ExtractionOutput,
  SynthesisOutput,
} from "./schemas";
import {
  isVerified,
  type Contradiction,
  type CriteriaSnapshot,
  type Fact,
  type MissingInformation,
  type ScoreOutcome,
  type Segment,
} from "./types";

/**
 * Client SIMULÉ — développement et tests uniquement.
 *
 * Il n'appelle aucun modèle : il produit des sorties par de simples règles de mots-clés, pour
 * permettre de faire tourner le pipeline, la file d'attente et l'interface sans clé d'API.
 * Ses résultats n'ont AUCUNE valeur d'analyse et sont marqués `simulated` jusque dans
 * l'interface. Il est impossible de l'instancier en production.
 */

export const SIMULATED_MODEL_NAME = "simulation-locale";

const MONTHS: Record<string, string> = {
  janvier: "01",
  février: "02",
  fevrier: "02",
  mars: "03",
  avril: "04",
  mai: "05",
  juin: "06",
  juillet: "07",
  août: "08",
  aout: "08",
  septembre: "09",
  octobre: "10",
  novembre: "11",
  décembre: "12",
  decembre: "12",
};
const DATE =
  /(\d{1,2})(?:er)?\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(\d{4})/i;
const CERTIFICATION = /(ISO\s?\d{4,5}|Qualifelec|MASE|Qualibat|HDS)/i;

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 20 && sentence.length <= 300);
}

function simulateExtraction(segments: readonly Segment[]): ExtractionOutput {
  const out: ExtractionOutput = {
    summary: [],
    requirements: [],
    deliverables: [],
    documents: [],
    dates: [],
    risks: [],
  };
  const seenFields = new Set<string>();

  for (const segment of segments) {
    for (const sentence of sentences(segment.text)) {
      const base = {
        source_locator: segment.number,
        quote: sentence,
        confidence: "medium" as const,
      };
      const lower = sentence.toLowerCase();

      const field = /^objet\b|objet du marché|subject/i.test(sentence)
        ? "subject"
        : /émetteur|acheteur|maître d'ouvrage|pouvoir adjudicateur/i.test(sentence)
          ? "issuer"
          : /budget|montant estim/i.test(sentence) && /\d/.test(sentence)
            ? "budget"
            : /lieu d'exécution|site de|localisation/i.test(sentence)
              ? "location"
              : null;
      if (field && !seenFields.has(field)) {
        seenFields.add(field);
        out.summary.push({ field, value: sentence.slice(0, 200), ...base });
      }

      if (
        /\b(doit|doivent|obligatoire|exigé|exigée|impératif|shall|must|required)\b/i.test(sentence)
      ) {
        out.requirements.push({
          title: sentence.slice(0, 80),
          description: sentence,
          category:
            CERTIFICATION.test(sentence) || /certifi|qualifi|habilit/.test(lower)
              ? "certification"
              : /cyber|sécurité/.test(lower)
                ? "cybersecurity"
                : /délai|semaine|planning|calendrier/.test(lower)
                  ? "planning"
                  : /maintenance/.test(lower)
                    ? "maintenance"
                    : "technical",
          obligation: "mandatory",
          ...base,
        });
      } else if (/\b(souhaité|souhaitée|recommandé|de préférence|should)\b/i.test(sentence)) {
        out.requirements.push({
          title: sentence.slice(0, 80),
          description: sentence,
          category: "technical",
          obligation: "recommended",
          ...base,
        });
      }

      if (
        /pénalit|penalt|responsabilité|liabilit|garantie|propriété intellectuelle/i.test(sentence)
      ) {
        out.risks.push({
          category: /pénalit|penalt/i.test(sentence)
            ? "penalties"
            : /responsab|liabilit/i.test(sentence)
              ? "liability"
              : /garantie/i.test(sentence)
                ? "warranty"
                : "intellectual_property",
          title: "Clause à examiner attentivement",
          explanation: sentence,
          severity: "medium",
          trigger: sentence.slice(0, 200),
          human_check: "Faire relire cette clause par une personne compétente.",
          ...base,
        });
      }

      const date = DATE.exec(sentence);
      if (date) {
        const [, day, month, year] = date;
        out.dates.push({
          kind: /remise|offres|date limite|deadline/i.test(sentence)
            ? "submission_deadline"
            : /démarrage|start/i.test(sentence)
              ? "start"
              : /livraison|delivery/i.test(sentence)
                ? "delivery"
                : "other",
          label: sentence.slice(0, 80),
          original_value: date[0],
          normalized_value: `${year}-${MONTHS[month!.toLowerCase()]}-${day!.padStart(2, "0")}`,
          ...base,
        });
        if (/remise|offres|date limite/i.test(sentence) && !seenFields.has("submission_deadline")) {
          seenFields.add("submission_deadline");
          out.summary.push({ field: "submission_deadline", value: date[0], ...base });
        }
      }

      if (/livrable|remet un|remettra|dossier d'ouvrages/i.test(sentence)) {
        out.deliverables.push({
          title: sentence.slice(0, 80),
          description: sentence,
          format: null,
          due: null,
          owner: null,
          frequency: null,
          ...base,
        });
      }
    }
  }
  return out;
}

const textOf = (fact: Fact) => `${fact.title} ${fact.description}`.toLowerCase();

function simulateEvaluation(
  facts: readonly Fact[],
  criteria: CriteriaSnapshot | null,
): EvaluationOutput {
  const verified = facts.filter(isVerified);
  const out: EvaluationOutput = { dimensions: [], blocker_candidates: [], strengths: [] };
  if (!criteria) return out;
  const ids = (list: Fact[]) => list.slice(0, 10).map((fact) => fact.id);

  const technical = verified.filter(
    (fact) => fact.type === "requirement" && fact.attributes.category !== "certification",
  );
  const skills = [...criteria.expertise, ...criteria.technologies]
    .map((value) => value.toLowerCase())
    .filter(Boolean);
  if (technical.length > 0 && skills.length > 0) {
    const matched = technical.filter((fact) =>
      skills.some((skill) => textOf(fact).includes(skill)),
    );
    const ratio = matched.length / technical.length;
    out.dimensions.push({
      dimension: "technical_fit",
      level: ratio >= 0.6 ? "good" : ratio > 0 ? "partial" : "weak",
      justification: `[Simulation] ${matched.length} exigence(s) sur ${technical.length} mentionnent une compétence saisie.`,
      fact_ids: ids(matched.length > 0 ? matched : technical),
      criteria_used: ["expertise", "technologies"],
      missing_information: [],
      confidence: "low",
    });
  }

  const certifications = verified.filter(
    (fact) => fact.type === "requirement" && fact.attributes.category === "certification",
  );
  for (const fact of certifications) {
    const required = CERTIFICATION.exec(`${fact.description} ${fact.sources[0]?.quote ?? ""}`)?.[0];
    if (required) {
      out.blocker_candidates.push({
        type: "certification_missing",
        fact_id: fact.id,
        criterion: "certifications",
        criterion_value: criteria.certifications.join(", ") || "aucune",
        required_value: required,
        explanation: `[Simulation] Certification mentionnée : ${required}.`,
      });
    }
  }
  if (certifications.length > 0) {
    out.dimensions.push({
      dimension: "eligibility",
      level: "partial",
      justification: "[Simulation] Des certifications sont mentionnées dans le document.",
      fact_ids: ids(certifications),
      criteria_used: ["certifications"],
      missing_information: [],
      confidence: "low",
    });
  }

  const dates = verified.filter((fact) => fact.type === "date");
  if (dates.length > 0) {
    out.dimensions.push({
      dimension: "schedule",
      level: "good",
      justification: "[Simulation] Des échéances datées figurent dans le document.",
      fact_ids: ids(dates),
      criteria_used: ["minimum_lead_time_days"],
      missing_information: [],
      confidence: "low",
    });
  }
  for (const [dimension, field] of [
    ["geography", "location"],
    ["budget", "budget"],
  ] as const) {
    const found = verified.filter(
      (fact) => fact.type === "summary" && fact.attributes.field === field,
    );
    if (found.length > 0) {
      out.dimensions.push({
        dimension,
        level: "good",
        justification: `[Simulation] Information trouvée dans le document.`,
        fact_ids: ids(found),
        criteria_used:
          dimension === "geography" ? ["geographic_scope"] : ["minimum_budget", "maximum_budget"],
        missing_information: [],
        confidence: "low",
      });
    }
  }
  return out;
}

function simulateSynthesis(context: {
  facts: Fact[];
  contradictions: Contradiction[];
  missingInformation: MissingInformation[];
  outcome: ScoreOutcome;
}): SynthesisOutput {
  const verified = context.facts.filter(isVerified);
  const subject = verified.find(
    (fact) => fact.type === "summary" && fact.attributes.field === "subject",
  );
  const requirements = verified
    .filter((fact) => fact.type === "requirement")
    .slice(0, 20)
    .map((fact) => fact.id);
  return {
    headline: `[Résultat simulé, sans modèle] ${subject?.description ?? "Objet du dossier non identifié."}`,
    verdict_explanation: `[Simulation] Le calcul aboutit au verdict ${context.outcome.verdict} avec une couverture de ${context.outcome.coverage} %.`,
    questions: [
      ...context.contradictions
        .slice(0, 5)
        .map((item) => ({
          priority: "HIGH" as const,
          question: item.question.slice(0, 500),
          rationale: "Deux passages du document ne concordent pas.",
          origin: "contradiction" as const,
          fact_ids: [...item.fact_ids],
        })),
      ...context.missingInformation
        .slice(0, 8)
        .map((item) => ({
          priority: item.critical ? ("CRITICAL" as const) : ("MEDIUM" as const),
          question: `Pouvez-vous préciser : ${item.topic} ?`,
          rationale: item.why_it_matters.slice(0, 500),
          origin: "missing_information" as const,
          fact_ids: [],
        })),
    ],
    response_plan: [
      {
        section: "understanding",
        title: "Compréhension du besoin",
        objective: "Reformuler le besoin exprimé dans le dossier.",
        key_points: ["Contexte et objet", "Périmètre attendu"],
        requirement_ids: requirements,
        internal_inputs_needed: ["Références comparables"],
      },
    ],
  };
}

export class SimulatedLlmClient implements LlmClient {
  readonly simulated = true;
  readonly modelName = SIMULATED_MODEL_NAME;

  constructor() {
    if (isProduction()) {
      throw new Error("Le client d'analyse simulé ne peut pas être utilisé en production.");
    }
  }

  async verifyModel(): Promise<void> {}

  async countTokens(): Promise<number | null> {
    return null;
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResponse<T>> {
    const context = request.simulationContext as Record<string, unknown>;
    let raw: ExtractionOutput | ConsolidationOutput | EvaluationOutput | SynthesisOutput;
    if (request.step === "extract") raw = simulateExtraction(context.segments as Segment[]);
    else if (request.step === "consolidate") raw = { contradictions: [], missing_information: [] };
    else if (request.step === "evaluate")
      raw = simulateEvaluation(
        context.facts as Fact[],
        context.criteria as CriteriaSnapshot | null,
      );
    else raw = simulateSynthesis(context as never);

    const parsed = request.schema.safeParse(raw);
    if (!parsed.success) throw new LlmError("invalid_output", { cause: parsed.error });
    return { data: parsed.data, usage: ZERO_USAGE, model: SIMULATED_MODEL_NAME, durationMs: 0 };
  }
}

export type { SummaryEntry };
