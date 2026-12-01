import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@/lib/ai/result";
import type { Fact, FactSource } from "@/lib/ai/types";
import {
  buildReportModel,
  evidenceKind,
  PROGRESS_STEPS,
  progressStep,
  stepStates,
} from "@/lib/report/model";
import { ANALYSIS_JOB_STAGES } from "@/lib/analysis/status";
import { fr } from "@/lib/i18n/fr";

const source = (status: FactSource["status"]): FactSource => ({
  locator: 2,
  quote: "Le titulaire doit être certifié ISO 27001.",
  status,
  method: status === "UNVERIFIED" ? "not_found" : "exact",
  matched_locator: status === "UNVERIFIED" ? null : 2,
});

function fact(overrides: Partial<Fact> & Pick<Fact, "id" | "type">): Fact {
  const status = overrides.verification_status ?? "VERIFIED_EXACT";
  return {
    title: `Fait ${overrides.id}`,
    description: "Description",
    confidence: "high",
    verification_status: status,
    basis: "document",
    sources: [source(status)],
    attributes: {},
    ...overrides,
  };
}

function resultWith(facts: Fact[], extra: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    schema_version: "result-1",
    locator_type: "page",
    simulated: false,
    headline: "Synthèse",
    verdict: {
      value: "CLARIFY",
      score: 55,
      coverage: 80,
      confidence: "medium",
      provisional: false,
      reasons: [],
      explanation: "Explication",
    },
    summary: [],
    facts,
    contradictions: [],
    missing_information: [],
    company: { criteria_provided: true, criteria: null },
    evaluation: { dimensions: [], blockers: [], strengths: [] },
    questions: [],
    response_plan: [],
    stats: {
      citations: {
        produced: 0,
        exact: 0,
        normalized: 0,
        neighbor: 0,
        rejected: 0,
        verified_rate: 1,
      },
      facts_total: facts.length,
      facts_unverified: 0,
      merged_duplicates: 0,
      discarded_references: 0,
      segments: 3,
      batches: 1,
      strategy: "single_call",
    },
    ...extra,
  };
}

describe("nature de la preuve", () => {
  it("distingue vérifié, déduction et non vérifié", () => {
    expect(evidenceKind({ basis: "document", verification_status: "VERIFIED_EXACT" })).toBe(
      "verified",
    );
    expect(evidenceKind({ basis: "document", verification_status: "VERIFIED_NORMALIZED" })).toBe(
      "verified",
    );
    expect(evidenceKind({ basis: "document", verification_status: "VERIFIED_NEIGHBOR" })).toBe(
      "verified",
    );
    expect(evidenceKind({ basis: "document", verification_status: "UNVERIFIED" })).toBe(
      "unverified",
    );
    expect(evidenceKind({ basis: "inference", verification_status: "UNVERIFIED" })).toBe(
      "inference",
    );
  });
});

describe("modèle de présentation du rapport", () => {
  it("ne mélange jamais un fait non vérifié aux faits vérifiés", () => {
    const model = buildReportModel(
      resultWith([
        fact({ id: "REQ-001", type: "requirement" }),
        fact({ id: "REQ-002", type: "requirement", verification_status: "UNVERIFIED" }),
        fact({
          id: "DOC-001",
          type: "document",
          basis: "inference",
          verification_status: "UNVERIFIED",
          sources: [],
        }),
      ]),
    );
    expect(model.requirements.verified.map((f) => f.id)).toEqual(["REQ-001"]);
    expect(model.requirements.unverified.map((f) => f.id)).toEqual(["REQ-002"]);
    expect(model.documents.inferred.map((f) => f.id)).toEqual(["DOC-001"]);
    expect(model.documents.verified).toEqual([]);
    expect(model.counts.requirements).toBe(2);
  });

  it("classe les exigences obligatoires d'abord et conserve l'ordre du document à rang égal", () => {
    const model = buildReportModel(
      resultWith([
        fact({ id: "REQ-001", type: "requirement", attributes: { obligation: "recommended" } }),
        fact({ id: "REQ-002", type: "requirement", attributes: { obligation: "mandatory" } }),
        fact({ id: "REQ-003", type: "requirement", attributes: { obligation: "ambiguous" } }),
        fact({ id: "REQ-004", type: "requirement", attributes: { obligation: "mandatory" } }),
      ]),
    );
    expect(model.requirements.verified.map((f) => f.id)).toEqual([
      "REQ-002",
      "REQ-004",
      "REQ-003",
      "REQ-001",
    ]);
  });

  it("trie les dates normalisées par ordre chronologique, les autres ensuite", () => {
    const model = buildReportModel(
      resultWith([
        fact({
          id: "DAT-001",
          type: "date",
          attributes: { normalized_value: null, original_value: "T2" },
        }),
        fact({ id: "DAT-002", type: "date", attributes: { normalized_value: "2027-06-01" } }),
        fact({ id: "DAT-003", type: "date", attributes: { normalized_value: "2027-03-15" } }),
      ]),
    );
    expect(model.dates.verified.map((f) => f.id)).toEqual(["DAT-003", "DAT-002", "DAT-001"]);
  });

  it("place les risques forts, les questions critiques et les blocages confirmés en tête", () => {
    const model = buildReportModel(
      resultWith(
        [
          fact({ id: "RSK-001", type: "risk", attributes: { severity: "low" } }),
          fact({ id: "RSK-002", type: "risk", attributes: { severity: "high" } }),
        ],
        {
          questions: [
            { priority: "LOW", question: "Q1", rationale: "R", origin: "ambiguity", fact_ids: [] },
            {
              priority: "CRITICAL",
              question: "Q2",
              rationale: "R",
              origin: "contradiction",
              fact_ids: [],
            },
          ],
          missing_information: [
            {
              topic: "Budget",
              why_it_matters: "x",
              critical: false,
              origin: "summary_field",
              field: "budget",
            },
            {
              topic: "Objet",
              why_it_matters: "x",
              critical: true,
              origin: "summary_field",
              field: "subject",
            },
          ],
          evaluation: {
            dimensions: [],
            strengths: [],
            blockers: [
              {
                type: "geography_incompatible",
                status: "potential",
                condition: "c1",
                fact_id: "REQ-001",
                criterion: "geographic_scope",
                criterion_value: "v",
                evidence: "e",
                verification_status: "VERIFIED_EXACT",
              },
              {
                type: "certification_missing",
                status: "confirmed",
                condition: "c2",
                fact_id: "REQ-002",
                criterion: "certifications",
                criterion_value: "v",
                evidence: "e",
                verification_status: "VERIFIED_EXACT",
              },
            ],
          },
        },
      ),
    );
    expect(model.risks.verified.map((f) => f.id)).toEqual(["RSK-002", "RSK-001"]);
    expect(model.questions.map((q) => q.question)).toEqual(["Q2", "Q1"]);
    expect(model.clarifications.critical.map((m) => m.topic)).toEqual(["Objet"]);
    expect(model.blockers.confirmed.map((b) => b.condition)).toEqual(["c2"]);
    expect(model.blockers.potential.map((b) => b.condition)).toEqual(["c1"]);
    expect(model.counts.blockers).toBe(2);
  });
});

describe("progression affichée pendant l'analyse", () => {
  it("fait correspondre chaque étape technique à un état métier libellé", () => {
    for (const stage of ANALYSIS_JOB_STAGES) {
      const step = progressStep({ status: "running", stage });
      expect(PROGRESS_STEPS).toContain(step);
      expect(fr.report.stages[step]).toBeTruthy();
    }
    expect(progressStep(null)).toBe("prepare");
    expect(progressStep({ status: "queued", stage: "prepare" })).toBe("prepare");
    expect(progressStep({ status: "running", stage: "consolidate" })).toBe("qualify");
    expect(progressStep({ status: "running", stage: "evaluate" })).toBe("qualify");
    expect(progressStep({ status: "succeeded", stage: "finalize" })).toBe("done");
  });

  it("ne progresse que dans l'ordre : étapes faites, étape active, étapes à venir", () => {
    const states = stepStates("verify_citations");
    expect(states.map((s) => s.state)).toEqual([
      "done",
      "done",
      "active",
      "pending",
      "pending",
      "pending",
      "pending",
    ]);
    expect(stepStates("done").every((s) => s.state === "done")).toBe(true);
    expect(stepStates("prepare")[0]?.state).toBe("active");
  });

  it("n'expose aucun pourcentage dans les libellés", () => {
    expect(Object.values(fr.report.stages).join(" ")).not.toMatch(/%|\d/);
  });
});
