import { DEDUPLICATION } from "@/lib/config/analysis";
import {
  bestStatus,
  citationStats,
  normalizeForMatch,
  SegmentIndex,
  verifySource,
} from "./citations";
import type { ConsolidationOutput, ExtractionOutput, SummaryField } from "./schemas";
import { SUMMARY_FIELDS } from "./schemas";
import {
  FACT_ID_PREFIX,
  isVerified,
  type CitationStats,
  type Contradiction,
  type Fact,
  type FactSource,
  type FactType,
  type MissingInformation,
  type Segment,
} from "./types";

/**
 * Consolidation déterministe des faits extraits : vérification des sources, contrôle des
 * dates, fusion des doublons, attribution des identifiants, détection de contradictions par
 * règles. Aucun appel au modèle ici.
 */

type Draft = Omit<Fact, "id" | "verification_status">;

const SUMMARY_LABELS: Record<SummaryField, string> = {
  issuer: "Organisation émettrice",
  subject: "Objet",
  context: "Contexte",
  service_nature: "Nature de la prestation",
  scope: "Périmètre",
  location: "Localisation",
  budget: "Budget",
  currency: "Devise",
  submission_deadline: "Date limite de remise",
  project_duration: "Durée du projet",
  start_date: "Date de démarrage",
  technologies: "Technologies",
  constraints: "Contraintes",
};

export function summaryLabel(field: SummaryField): string {
  return SUMMARY_LABELS[field];
}

/** Nombres présents dans un texte : deux faits qui n'ont pas les mêmes ne sont jamais fusionnés. */
export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")).sort();
}

function tokens(text: string, maskNumbers = false): Set<string> {
  const base = normalizeForMatch(text);
  const normalized = maskNumbers ? base.replace(/\d+(?:[.,]\d+)?/g, "#") : base;
  return new Set(
    normalized.split(/[^\p{L}\p{N}#]+/u).filter((token) => token.length > 1 || token === "#"),
  );
}

export function similarity(a: string, b: string, maskNumbers = false): number {
  const left = tokens(a, maskNumbers);
  const right = tokens(b, maskNumbers);
  if (left.size === 0 || right.size === 0) return 0;
  let common = 0;
  for (const token of left) if (right.has(token)) common++;
  return common / (left.size + right.size - common);
}

const content = (fact: Pick<Fact, "title" | "description">) => `${fact.title} ${fact.description}`;

function sameNumbers(a: Draft, b: Draft): boolean {
  const of = (fact: Draft) =>
    numbersIn(`${content(fact)} ${fact.sources.map((s) => s.quote).join(" ")}`).join("|");
  return of(a) === of(b);
}

/**
 * Deux faits sont le même fait si leur type et leurs attributs discriminants sont identiques,
 * que leurs nombres sont identiques, et que leur extrait est le même ou leur contenu presque
 * identique. Une simple proximité de sens ne suffit pas.
 */
function isDuplicate(a: Draft, b: Draft): boolean {
  if (a.type !== b.type || a.basis !== b.basis) return false;
  for (const key of ["field", "category", "kind"]) {
    if ((a.attributes[key] ?? null) !== (b.attributes[key] ?? null)) return false;
  }
  if (!sameNumbers(a, b)) return false;
  const quotesA = new Set(a.sources.map((s) => normalizeForMatch(s.quote)));
  const sameQuote = b.sources.some((s) => quotesA.has(normalizeForMatch(s.quote)));
  if (sameQuote && similarity(content(a), content(b)) >= 0.5) return true;
  return similarity(content(a), content(b)) >= DEDUPLICATION.minSimilarity;
}

function mergeInto(target: Draft, duplicate: Draft): void {
  const seen = new Set(target.sources.map((s) => `${s.locator}|${normalizeForMatch(s.quote)}`));
  for (const source of duplicate.sources) {
    const key = `${source.locator}|${normalizeForMatch(source.quote)}`;
    if (!seen.has(key)) {
      target.sources.push(source);
      seen.add(key);
    }
  }
  // Deux passages qui ne s'accordent pas sur le caractère obligatoire : on ne tranche pas.
  if (
    target.type === "requirement" &&
    duplicate.attributes.obligation &&
    target.attributes.obligation !== duplicate.attributes.obligation
  ) {
    target.attributes.obligation = "ambiguous";
  }
  if (target.confidence !== duplicate.confidence && duplicate.confidence === "low")
    target.confidence = "low";
}

/** Une date normalisée n'est conservée que si son année figure réellement dans le passage cité. */
function yearIsSupported(
  normalized: string,
  original: string,
  quote: string,
  segmentText: string | undefined,
): boolean {
  const year = normalized.slice(0, 4);
  return [original, quote, segmentText ?? ""].some((text) => text.includes(year));
}

function draftsFromBatch(output: ExtractionOutput, index: SegmentIndex): Draft[] {
  const drafts: Draft[] = [];
  const source = (locator: number, quote: string): FactSource[] => [
    verifySource(index, locator, quote),
  ];

  for (const item of output.summary) {
    drafts.push({
      type: "summary",
      title: SUMMARY_LABELS[item.field],
      description: item.value,
      confidence: item.confidence,
      basis: "document",
      sources: source(item.source_locator, item.quote),
      attributes: { field: item.field, value: item.value },
    });
  }
  for (const item of output.requirements) {
    drafts.push({
      type: "requirement",
      title: item.title,
      description: item.description,
      confidence: item.confidence,
      basis: "document",
      sources: source(item.source_locator, item.quote),
      attributes: { category: item.category, obligation: item.obligation },
    });
  }
  for (const item of output.deliverables) {
    drafts.push({
      type: "deliverable",
      title: item.title,
      description: item.description,
      confidence: item.confidence,
      basis: "document",
      sources: source(item.source_locator, item.quote),
      attributes: {
        format: item.format,
        due: item.due,
        owner: item.owner,
        frequency: item.frequency,
      },
    });
  }
  for (const item of output.documents) {
    // Une pièce n'est « explicitement demandée » que si elle s'appuie sur un extrait ; à
    // défaut, elle est classée comme déduction, jamais l'inverse.
    const explicit =
      item.basis === "explicit" && item.source_locator !== null && item.quote !== null;
    drafts.push({
      type: "document",
      title: item.title,
      description: item.description,
      confidence: item.confidence,
      basis: explicit ? "document" : "inference",
      sources: explicit ? source(item.source_locator!, item.quote!) : [],
      attributes: {
        rationale: item.rationale,
        declared_basis: item.basis,
      },
    });
  }
  for (const item of output.dates) {
    const sources = source(item.source_locator, item.quote);
    const located = sources[0]!.matched_locator ?? item.source_locator;
    const supported =
      item.normalized_value !== null &&
      yearIsSupported(item.normalized_value, item.original_value, item.quote, index.text(located));
    drafts.push({
      type: "date",
      title: item.label,
      description: item.original_value,
      confidence: item.confidence,
      basis: "document",
      sources,
      attributes: {
        kind: item.kind,
        original_value: item.original_value,
        normalized_value: supported ? item.normalized_value : null,
        normalization_rejected:
          item.normalized_value !== null && !supported ? "year_not_in_source" : null,
      },
    });
  }
  for (const item of output.risks) {
    drafts.push({
      type: "risk",
      title: item.title,
      description: item.explanation,
      confidence: item.confidence,
      basis: "document",
      sources: source(item.source_locator, item.quote),
      attributes: {
        category: item.category,
        severity: item.severity,
        trigger: item.trigger,
        human_check: item.human_check,
      },
    });
  }
  return drafts;
}

export type ConsolidatedFacts = {
  facts: Fact[];
  citations: CitationStats;
  /** Nombre de faits fusionnés comme doublons. */
  merged: number;
};

/**
 * Transforme les sorties d'extraction (un ou plusieurs lots) en faits vérifiés, dédupliqués
 * et identifiés. L'ordre est celui du document : les identifiants sont donc reproductibles.
 */
export function consolidateFacts(
  outputs: readonly ExtractionOutput[],
  segments: readonly Segment[],
): ConsolidatedFacts {
  const index = new SegmentIndex(segments);
  const drafts = outputs.flatMap((output) => draftsFromBatch(output, index));

  // Les statistiques portent sur toutes les citations produites par le modèle, avant fusion.
  const citations = citationStats(drafts.flatMap((draft) => draft.sources));

  const kept: Draft[] = [];
  let merged = 0;
  for (const draft of drafts) {
    const existing = kept.find((candidate) => isDuplicate(candidate, draft));
    if (existing) {
      mergeInto(existing, draft);
      merged++;
    } else {
      kept.push({ ...draft, sources: [...draft.sources], attributes: { ...draft.attributes } });
    }
  }

  const counters = new Map<FactType, number>();
  const facts = kept.map((draft): Fact => {
    const next = (counters.get(draft.type) ?? 0) + 1;
    counters.set(draft.type, next);
    return {
      ...draft,
      id: `${FACT_ID_PREFIX[draft.type]}-${String(next).padStart(3, "0")}`,
      verification_status: bestStatus(draft.sources),
    };
  });

  return { facts, citations, merged };
}

const KEY_DATE_KINDS = new Set(["submission_deadline", "delivery", "start", "questions_deadline"]);
const CONFLICT_FIELDS = new Set([
  "submission_deadline",
  "project_duration",
  "start_date",
  "budget",
]);

const locatorOf = (fact: Fact) => fact.sources[0]?.matched_locator ?? fact.sources[0]?.locator ?? 0;

/**
 * Contradictions détectables sans modèle, entre faits vérifiés uniquement :
 *   1. deux dates de même nature dont les valeurs normalisées diffèrent ;
 *   2. un même champ de synthèse (délai, durée, budget, démarrage) donné avec des nombres différents ;
 *   3. deux exigences ou livrables au libellé presque identique mais aux nombres différents.
 * La contradiction est signalée, jamais tranchée.
 */
export function detectRuleContradictions(facts: readonly Fact[]): Omit<Contradiction, "id">[] {
  const verified = facts.filter(isVerified);
  const found: Omit<Contradiction, "id">[] = [];

  const add = (a: Fact, b: Fact, nature: string, key: boolean) => {
    found.push({
      fact_ids: [a.id, b.id],
      nature,
      explanation: `« ${a.description} » (repère ${locatorOf(a)}) et « ${b.description} » (repère ${locatorOf(b)}) ne concordent pas.`,
      severity: key ? "high" : "medium",
      confidence: "medium",
      critical: key,
      question: `Le document indique à la fois « ${a.description} » et « ${b.description} » : quelle valeur faut-il retenir ?`,
      detected_by: "rule",
    });
  };

  for (let i = 0; i < verified.length; i++) {
    for (let j = i + 1; j < verified.length; j++) {
      const a = verified[i]!;
      const b = verified[j]!;
      if (a.type !== b.type) continue;

      if (a.type === "date") {
        const kind = a.attributes.kind;
        const va = a.attributes.normalized_value;
        const vb = b.attributes.normalized_value;
        if (kind && kind !== "other" && kind === b.attributes.kind && va && vb && va !== vb) {
          add(a, b, "Deux dates différentes pour le même jalon", KEY_DATE_KINDS.has(kind));
        }
      } else if (a.type === "summary") {
        const field = a.attributes.field;
        if (field && field === b.attributes.field && CONFLICT_FIELDS.has(field)) {
          const na = numbersIn(a.description).join("|");
          const nb = numbersIn(b.description).join("|");
          if (na && nb && na !== nb)
            add(a, b, "Deux valeurs différentes pour la même information", true);
        }
      } else if (a.type === "requirement" || a.type === "deliverable") {
        const na = numbersIn(content(a)).join("|");
        const nb = numbersIn(content(b)).join("|");
        if (na && nb && na !== nb && similarity(content(a), content(b), true) >= 0.75) {
          const mandatory =
            a.attributes.obligation === "mandatory" || b.attributes.obligation === "mandatory";
          add(a, b, "Deux exigences proches aux valeurs différentes", mandatory);
        }
      }
    }
  }
  return found;
}

const pairKey = (ids: readonly string[]) => [...ids].sort().join("|");

/**
 * Réunit les contradictions proposées par le modèle et celles détectées par règles.
 * Une contradiction du modèle n'est retenue que si elle désigne deux faits distincts,
 * existants et vérifiés ; les autres sont écartées et comptées.
 */
export function mergeContradictions(
  facts: readonly Fact[],
  model: ConsolidationOutput["contradictions"],
  rules: readonly Omit<Contradiction, "id">[],
): { contradictions: Contradiction[]; discarded: number } {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const seen = new Set<string>();
  const merged: Omit<Contradiction, "id">[] = [];
  let discarded = 0;

  for (const rule of rules) {
    const key = pairKey(rule.fact_ids);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(rule);
    }
  }
  for (const item of model) {
    const [first, second] = item.fact_ids;
    const a = first ? byId.get(first) : undefined;
    const b = second ? byId.get(second) : undefined;
    if (!a || !b || a.id === b.id || !isVerified(a) || !isVerified(b)) {
      discarded++;
      continue;
    }
    const key = pairKey([a.id, b.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const keyDate = [a, b].some(
      (fact) =>
        (fact.type === "date" && fact.attributes.kind === "submission_deadline") ||
        (fact.type === "summary" && fact.attributes.field === "submission_deadline"),
    );
    merged.push({
      fact_ids: [a.id, b.id],
      nature: item.nature,
      explanation: item.explanation,
      severity: item.severity,
      confidence: item.confidence,
      critical: item.severity === "high" || keyDate,
      question: item.question,
      detected_by: "model",
    });
  }

  return {
    contradictions: merged.map((item, index) => ({
      ...item,
      id: `CTR-${String(index + 1).padStart(3, "0")}`,
    })),
    discarded,
  };
}

export type SummaryEntry = {
  field: SummaryField;
  label: string;
  status: "found" | "not_found";
  /** Fait retenu pour ce champ : la première mention vérifiée dans l'ordre du document. */
  fact_id: string | null;
  value: string | null;
  /** Autres mentions du même champ, s'il y en a. */
  other_fact_ids: string[];
};

/** Synthèse : un champ n'est « trouvé » que s'il s'appuie sur un fait vérifié. */
export function buildSummary(facts: readonly Fact[]): SummaryEntry[] {
  return SUMMARY_FIELDS.map((field) => {
    const candidates = facts.filter(
      (fact) => fact.type === "summary" && fact.attributes.field === field && isVerified(fact),
    );
    const primary = candidates[0];
    return {
      field,
      label: SUMMARY_LABELS[field],
      status: primary ? "found" : "not_found",
      fact_id: primary?.id ?? null,
      value: primary?.description ?? null,
      other_fact_ids: candidates.slice(1).map((fact) => fact.id),
    };
  });
}

/** Informations manquantes : champs de synthèse absents, puis manques signalés par le modèle. */
export function buildMissingInformation(
  summary: readonly SummaryEntry[],
  model: ConsolidationOutput["missing_information"],
  criticalFields: readonly string[],
): MissingInformation[] {
  const missing: MissingInformation[] = summary
    .filter((entry) => entry.status === "not_found")
    .map((entry) => ({
      topic: entry.label,
      why_it_matters: "Information non trouvée dans le document.",
      critical: criticalFields.includes(entry.field),
      origin: "summary_field",
      field: entry.field,
    }));
  const known = new Set(missing.map((item) => normalizeForMatch(item.topic)));
  for (const item of model) {
    if (known.has(normalizeForMatch(item.topic))) continue;
    known.add(normalizeForMatch(item.topic));
    missing.push({ ...item, origin: "model", field: null });
  }
  return missing;
}
