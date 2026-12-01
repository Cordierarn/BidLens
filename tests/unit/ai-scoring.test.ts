import { describe, expect, it } from "vitest";
import {
  buildMissingInformation,
  buildSummary,
  consolidateFacts,
  detectRuleContradictions,
  mergeContradictions,
  numbersIn,
  similarity,
} from "@/lib/ai/consolidate";
import {
  ConsolidationOutput,
  EvaluationOutput,
  ExtractionOutput,
  SynthesisOutput,
  type EvaluationOutput as Evaluation,
} from "@/lib/ai/schemas";
import { computeScore, daysBetween, providedCriteria, type ScoringInput } from "@/lib/ai/scoring";
import type {
  CitationStats,
  Contradiction,
  CriteriaSnapshot,
  Fact,
  MissingInformation,
} from "@/lib/ai/types";
import { SCORE_DIMENSIONS, SCORING, SCORING_VERSION } from "@/lib/config/scoring";
import {
  dateItem,
  emptyCriteria,
  emptyExtraction,
  extraction,
  fullCriteria,
  noEvaluation,
  pages,
  requirement,
  risk,
  summaryItem,
} from "../support/ai-builders";

const DOC = pages(
  "Objet : modernisation de la supervision de la station de pompage de Valfictif. Émetteur : Syndicat des eaux fictif.",
  "Le titulaire doit être certifié ISO 27001. Le titulaire doit maîtriser le protocole OPC UA. La livraison intervient sous 12 semaines.",
  "Date limite de remise des offres : 15 mars 2027 à 12h00. Pénalités de retard : 500 euros par jour calendaire.",
  "Annexe : la livraison complète intervient sous 8 semaines. Le titulaire doit maîtriser le protocole OPC UA.",
);

const perfectCitations: CitationStats = {
  produced: 10,
  exact: 10,
  normalized: 0,
  neighbor: 0,
  rejected: 0,
  verified_rate: 1,
};

describe("schémas des sorties du modèle", () => {
  it("accepte une extraction vide ou bien formée", () => {
    expect(ExtractionOutput.safeParse(emptyExtraction()).success).toBe(true);
    expect(
      ExtractionOutput.safeParse(
        extraction({
          requirements: [
            requirement({ quote: "Le titulaire doit être certifié ISO 27001.", source_locator: 2 }),
          ],
        }),
      ).success,
    ).toBe(true);
  });

  it("rejette une valeur hors énumération, un repère invalide, une confiance non bornée ou un champ manquant", () => {
    const base = requirement({
      quote: "Le titulaire doit être certifié ISO 27001.",
      source_locator: 2,
    });
    const invalid = [
      { ...base, obligation: "indispensable" },
      { ...base, category: "juridique" },
      { ...base, confidence: 0.93 },
      { ...base, confidence: "certaine" },
      { ...base, source_locator: 0 },
      { ...base, source_locator: 2.5 },
      { ...base, quote: "" },
      { ...base, quote: "x".repeat(601) },
      { title: base.title, description: base.description },
    ];
    for (const item of invalid) {
      expect(
        ExtractionOutput.safeParse(extraction({ requirements: [item as never] })).success,
        JSON.stringify(item).slice(0, 60),
      ).toBe(false);
    }
  });

  it("le modèle ne peut fournir ni statut de vérification, ni identifiant, ni score, ni verdict", () => {
    for (const schema of [
      ExtractionOutput,
      ConsolidationOutput,
      EvaluationOutput,
      SynthesisOutput,
    ]) {
      const serialized = JSON.stringify(schema.shape);
      expect(Object.keys(schema.shape)).not.toContain("verdict");
      expect(Object.keys(schema.shape)).not.toContain("score");
      expect(serialized).not.toContain("verification_status");
    }
    const requirementShape = ExtractionOutput.shape.requirements.element.shape;
    expect(Object.keys(requirementShape)).not.toContain("id");
    expect(Object.keys(requirementShape)).not.toContain("verification_status");
  });

  it("n'accepte qu'une date normalisée complète", () => {
    const parse = (normalized_value: string | null) =>
      ExtractionOutput.safeParse(
        extraction({
          dates: [
            dateItem({
              quote: "15 mars 2027 à 12h00",
              source_locator: 3,
              kind: "submission_deadline",
              normalized_value,
            }),
          ],
        }),
      ).success;
    expect(parse("2027-03-15")).toBe(true);
    expect(parse(null)).toBe(true);
    expect(parse("15/03/2027")).toBe(false);
    expect(parse("2027-03")).toBe(false);
  });

  it("les références de faits doivent avoir la forme d'un identifiant BidLens", () => {
    const ok = {
      contradictions: [
        {
          fact_ids: ["REQ-001", "REQ-002"],
          nature: "n",
          explanation: "e",
          severity: "high",
          confidence: "medium",
          question: "q",
        },
      ],
      missing_information: [],
    };
    expect(ConsolidationOutput.safeParse(ok).success).toBe(true);
    expect(
      ConsolidationOutput.safeParse({
        ...ok,
        contradictions: [{ ...ok.contradictions[0], fact_ids: ["REQ-001"] }],
      }).success,
    ).toBe(false);
    expect(
      ConsolidationOutput.safeParse({
        ...ok,
        contradictions: [{ ...ok.contradictions[0], fact_ids: ["1", "2"] }],
      }).success,
    ).toBe(false);
  });
});

describe("consolidation des faits", () => {
  it("vérifie chaque source et attribue des identifiants stables, dans l'ordre du document", () => {
    const { facts, citations } = consolidateFacts(
      [
        extraction({
          summary: [
            summaryItem({
              field: "subject",
              value: "Modernisation de la supervision",
              quote: "modernisation de la supervision de la station de pompage",
              source_locator: 1,
            }),
          ],
          requirements: [
            requirement({
              quote: "Le titulaire doit être certifié ISO 27001.",
              source_locator: 2,
              category: "certification",
            }),
            requirement({
              quote: "Le titulaire doit disposer d'une habilitation secret défense.",
              source_locator: 2,
            }),
          ],
        }),
      ],
      DOC,
    );
    expect(facts.map((f) => [f.id, f.verification_status])).toEqual([
      ["SUM-001", "VERIFIED_EXACT"],
      ["REQ-001", "VERIFIED_EXACT"],
      ["REQ-002", "UNVERIFIED"],
    ]);
    expect(citations).toMatchObject({ produced: 3, exact: 2, rejected: 1 });
    expect(facts[1]).toMatchObject({
      type: "requirement",
      basis: "document",
      attributes: { category: "certification", obligation: "mandatory" },
    });
    expect(facts[1]?.sources[0]).toMatchObject({
      locator: 2,
      status: "VERIFIED_EXACT",
      method: "exact",
    });
  });

  it("fusionne un fait répété dans plusieurs lots en conservant toutes ses sources", () => {
    const opc = (locator: number) =>
      requirement({
        title: "Maîtrise du protocole OPC UA",
        description: "Le titulaire doit maîtriser le protocole OPC UA.",
        quote: "Le titulaire doit maîtriser le protocole OPC UA.",
        source_locator: locator,
      });
    const { facts, merged } = consolidateFacts(
      [extraction({ requirements: [opc(2)] }), extraction({ requirements: [opc(4)] })],
      DOC,
    );
    expect(merged).toBe(1);
    expect(facts).toHaveLength(1);
    expect(facts[0]?.sources.map((s) => [s.locator, s.status])).toEqual([
      [2, "VERIFIED_EXACT"],
      [4, "VERIFIED_EXACT"],
    ]);
  });

  it("ne fusionne pas deux exigences proches dont les nombres diffèrent", () => {
    const { facts, merged } = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              title: "Délai de livraison",
              description: "La livraison intervient sous 12 semaines.",
              quote: "La livraison intervient sous 12 semaines.",
              source_locator: 2,
              category: "planning",
            }),
            requirement({
              title: "Délai de livraison",
              description: "La livraison complète intervient sous 8 semaines.",
              quote: "la livraison complète intervient sous 8 semaines",
              source_locator: 4,
              category: "planning",
            }),
          ],
        }),
      ],
      DOC,
    );
    expect(merged).toBe(0);
    expect(facts.map((f) => f.id)).toEqual(["REQ-001", "REQ-002"]);
  });

  it("ne fusionne pas deux exigences simplement proches par le sens, ni de catégories différentes", () => {
    const { facts } = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              title: "Certification sécurité",
              description: "Le titulaire doit être certifié ISO 27001.",
              quote: "Le titulaire doit être certifié ISO 27001.",
              source_locator: 2,
              category: "certification",
            }),
            requirement({
              title: "Compétence protocole",
              description: "Le titulaire doit maîtriser le protocole OPC UA.",
              quote: "Le titulaire doit maîtriser le protocole OPC UA.",
              source_locator: 2,
            }),
            requirement({
              title: "Compétence protocole",
              description: "Le titulaire doit maîtriser le protocole OPC UA.",
              quote: "Le titulaire doit maîtriser le protocole OPC UA.",
              source_locator: 2,
              category: "cybersecurity",
            }),
          ],
        }),
      ],
      DOC,
    );
    expect(facts).toHaveLength(3);
  });

  it("deux passages en désaccord sur le caractère obligatoire donnent une exigence « ambiguë »", () => {
    const base = {
      title: "Maîtrise du protocole OPC UA",
      description: "Le titulaire doit maîtriser le protocole OPC UA.",
      quote: "Le titulaire doit maîtriser le protocole OPC UA.",
    };
    const { facts } = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({ ...base, source_locator: 2 }),
            requirement({ ...base, source_locator: 4, obligation: "recommended" }),
          ],
        }),
      ],
      DOC,
    );
    expect(facts).toHaveLength(1);
    expect(facts[0]?.attributes.obligation).toBe("ambiguous");
  });

  it("une pièce sans extrait n'est jamais « explicitement demandée » : elle devient une déduction", () => {
    const { facts, citations } = consolidateFacts(
      [
        extraction({
          documents: [
            {
              title: "Attestation ISO 27001",
              description: "Preuve de certification.",
              basis: "explicit",
              source_locator: 2,
              quote: "Le titulaire doit être certifié ISO 27001.",
              rationale: null,
              confidence: "high",
            },
            {
              title: "Kbis",
              description: "Probablement attendu.",
              basis: "explicit",
              source_locator: null,
              quote: null,
              rationale: "Usage courant.",
              confidence: "low",
            },
            {
              title: "Références",
              description: "Probablement utiles.",
              basis: "inferred",
              source_locator: null,
              quote: null,
              rationale: "Non demandé explicitement.",
              confidence: "low",
            },
          ],
        }),
      ],
      DOC,
    );
    expect(facts.map((f) => [f.basis, f.verification_status, f.sources.length])).toEqual([
      ["document", "VERIFIED_EXACT", 1],
      ["inference", "UNVERIFIED", 0],
      ["inference", "UNVERIFIED", 0],
    ]);
    // Les déductions ne sont pas comptées comme des citations rejetées.
    expect(citations).toMatchObject({ produced: 1, rejected: 0 });
  });

  it("rejette une date normalisée dont l'année ne figure pas dans le document", () => {
    const { facts } = consolidateFacts(
      [
        extraction({
          dates: [
            dateItem({
              kind: "submission_deadline",
              quote: "Date limite de remise des offres : 15 mars 2027 à 12h00",
              source_locator: 3,
              original_value: "15 mars 2027 à 12h00",
              normalized_value: "2027-03-15",
            }),
            dateItem({
              kind: "delivery",
              quote: "La livraison intervient sous 12 semaines.",
              source_locator: 2,
              original_value: "sous 12 semaines",
              normalized_value: "2027-06-07",
            }),
          ],
        }),
      ],
      DOC,
    );
    expect(facts[0]?.attributes).toMatchObject({
      normalized_value: "2027-03-15",
      normalization_rejected: null,
    });
    expect(facts[1]?.attributes).toMatchObject({
      normalized_value: null,
      normalization_rejected: "year_not_in_source",
      original_value: "sous 12 semaines",
    });
  });

  it("la synthèse marque « non trouvé » tout champ sans fait vérifié", () => {
    const { facts } = consolidateFacts(
      [
        extraction({
          summary: [
            summaryItem({
              field: "subject",
              value: "Modernisation de la supervision",
              quote: "modernisation de la supervision de la station de pompage",
              source_locator: 1,
            }),
            summaryItem({
              field: "budget",
              value: "250 000 euros",
              quote: "Le budget prévisionnel est de 250 000 euros",
              source_locator: 1,
            }),
          ],
        }),
      ],
      DOC,
    );
    const summary = buildSummary(facts);
    expect(summary.find((s) => s.field === "subject")).toMatchObject({
      status: "found",
      fact_id: "SUM-001",
    });
    // Budget « extrait » mais introuvable dans le document : il n'est pas présenté comme un fait.
    expect(summary.find((s) => s.field === "budget")).toMatchObject({
      status: "not_found",
      value: null,
      fact_id: null,
    });
    expect(summary.find((s) => s.field === "start_date")).toMatchObject({ status: "not_found" });
    expect(summary).toHaveLength(13);

    const missing = buildMissingInformation(
      summary,
      [
        { topic: "Budget", why_it_matters: "doublon", critical: false },
        { topic: "Interlocuteur technique", why_it_matters: "Non précisé.", critical: false },
      ],
      SCORING.verdict.criticalFields,
    );
    expect(missing.filter((m) => m.topic === "Budget")).toHaveLength(1);
    expect(missing.find((m) => m.field === "submission_deadline")).toMatchObject({
      critical: true,
      origin: "summary_field",
    });
    expect(missing.find((m) => m.topic === "Interlocuteur technique")).toMatchObject({
      origin: "model",
      field: null,
    });
  });

  it("mesure la similarité et extrait les nombres", () => {
    expect(similarity("Livraison sous 12 semaines", "Livraison sous 12 semaines")).toBe(1);
    expect(
      similarity("Livraison sous 12 semaines", "Livraison complète sous 8 semaines", true),
    ).toBe(0.8);
    expect(similarity("", "texte")).toBe(0);
    expect(numbersIn("12 semaines, 2,5 % et 500 euros")).toEqual(["12", "2.5", "500"]);
  });
});

describe("contradictions", () => {
  const delivery = () =>
    consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              title: "Délai de livraison",
              description: "Livraison sous 12 semaines.",
              quote: "La livraison intervient sous 12 semaines.",
              source_locator: 2,
              category: "planning",
            }),
            requirement({
              title: "Délai de livraison",
              description: "Livraison complète sous 8 semaines.",
              quote: "la livraison complète intervient sous 8 semaines",
              source_locator: 4,
              category: "planning",
            }),
            requirement({
              quote: "Le titulaire doit être certifié ISO 27001.",
              source_locator: 2,
              category: "certification",
            }),
          ],
        }),
      ],
      DOC,
    ).facts;

  it("détecte par règle deux délais incompatibles et ne tranche pas", () => {
    const facts = delivery();
    const rules = detectRuleContradictions(facts);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      fact_ids: ["REQ-001", "REQ-002"],
      detected_by: "rule",
      critical: true,
      severity: "high",
    });
    expect(rules[0]?.question).toContain("quelle valeur faut-il retenir");
    // Les deux exigences restent toutes deux présentes : aucune n'est supprimée ni préférée.
    expect(facts.filter((f) => f.attributes.category === "planning")).toHaveLength(2);
  });

  it("détecte deux dates différentes pour un même jalon", () => {
    const doc = pages(
      "Remise des offres le 15 mars 2027.",
      "Les offres sont à remettre avant le 22 mars 2027.",
    );
    const { facts } = consolidateFacts(
      [
        extraction({
          dates: [
            dateItem({
              kind: "submission_deadline",
              quote: "Remise des offres le 15 mars 2027.",
              source_locator: 1,
              normalized_value: "2027-03-15",
            }),
            dateItem({
              kind: "submission_deadline",
              quote: "Les offres sont à remettre avant le 22 mars 2027.",
              source_locator: 2,
              normalized_value: "2027-03-22",
            }),
          ],
        }),
      ],
      doc,
    );
    expect(detectRuleContradictions(facts)).toMatchObject([
      { fact_ids: ["DAT-001", "DAT-002"], critical: true },
    ]);
  });

  it("ignore les faits non vérifiés et les valeurs identiques", () => {
    const { facts } = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              title: "Délai de livraison",
              description: "Livraison sous 12 semaines.",
              quote: "La livraison intervient sous 12 semaines.",
              source_locator: 2,
              category: "planning",
            }),
            requirement({
              title: "Délai de livraison",
              description: "Livraison sous 6 semaines.",
              quote: "La livraison intervient sous 6 semaines.",
              source_locator: 2,
              category: "planning",
            }),
          ],
        }),
      ],
      DOC,
    );
    expect(facts[1]?.verification_status).toBe("UNVERIFIED");
    expect(detectRuleContradictions(facts)).toEqual([]);
  });

  it("n'accepte une contradiction du modèle que sur deux faits distincts, existants et vérifiés", () => {
    const facts = delivery();
    const model = (ids: string[]) => ({
      fact_ids: ids,
      nature: "Conflit",
      explanation: "e",
      severity: "medium" as const,
      confidence: "medium" as const,
      question: "q",
    });
    const { contradictions, discarded } = mergeContradictions(
      facts,
      [
        model(["REQ-001", "REQ-003"]),
        model(["REQ-001", "REQ-999"]),
        model(["REQ-001", "REQ-001"]),
        model(["REQ-002", "REQ-001"]),
      ],
      detectRuleContradictions(facts),
    );
    expect(discarded).toBe(2);
    expect(contradictions.map((c) => [c.id, c.fact_ids, c.detected_by])).toEqual([
      ["CTR-001", ["REQ-001", "REQ-002"], "rule"],
      ["CTR-002", ["REQ-001", "REQ-003"], "model"],
    ]);
  });
});

describe("score, couverture, blocages et verdict", () => {
  const facts = (): Fact[] =>
    consolidateFacts(
      [
        extraction({
          summary: [
            summaryItem({
              field: "subject",
              value: "Modernisation de la supervision",
              quote: "modernisation de la supervision de la station de pompage",
              source_locator: 1,
            }),
            summaryItem({
              field: "issuer",
              value: "Syndicat des eaux fictif",
              quote: "Émetteur : Syndicat des eaux fictif",
              source_locator: 1,
            }),
            summaryItem({
              field: "submission_deadline",
              value: "15 mars 2027 à 12h00",
              quote: "Date limite de remise des offres : 15 mars 2027 à 12h00",
              source_locator: 3,
            }),
          ],
          requirements: [
            requirement({
              quote: "Le titulaire doit être certifié ISO 27001.",
              source_locator: 2,
              category: "certification",
            }),
            requirement({
              quote: "Le titulaire doit maîtriser le protocole OPC UA.",
              source_locator: 2,
            }),
          ],
          dates: [
            dateItem({
              kind: "submission_deadline",
              quote: "Date limite de remise des offres : 15 mars 2027 à 12h00",
              source_locator: 3,
              normalized_value: "2027-03-15",
            }),
          ],
          risks: [
            risk({
              quote: "Pénalités de retard : 500 euros par jour calendaire.",
              source_locator: 3,
              severity: "medium",
            }),
          ],
        }),
      ],
      DOC,
    ).facts;

  const level = (
    dimension: Evaluation["dimensions"][number]["dimension"],
    value: Evaluation["dimensions"][number]["level"],
    factIds = ["REQ-002"],
  ): Evaluation["dimensions"][number] => ({
    dimension,
    level: value,
    justification: "Justification fictive.",
    fact_ids: factIds,
    criteria_used: [],
    missing_information: [],
    confidence: "high",
  });

  const allStrong = (): Evaluation => ({
    dimensions: [
      level("technical_fit", "strong"),
      level("eligibility", "strong", ["REQ-001"]),
      level("schedule", "strong", ["DAT-001"]),
      level("geography", "strong", ["SUM-001"]),
      level("budget", "strong", ["SUM-001"]),
    ],
    blocker_candidates: [],
    strengths: [],
  });

  const input = (overrides: Partial<ScoringInput> = {}): ScoringInput => {
    const f = overrides.facts ?? facts();
    return {
      facts: f,
      summary: buildSummary(f as Fact[]),
      contradictions: [],
      missingInformation: [],
      criteria: fullCriteria({ certifications: ["ISO 9001", "ISO 27001"] }),
      evaluation: allStrong(),
      citations: perfectCitations,
      today: "2027-02-01",
      ...overrides,
    };
  };

  it("les pondérations sont versionnées et totalisent 100", () => {
    expect(SCORING_VERSION).toBe("scoring-1");
    expect(Object.keys(SCORING.weights).sort()).toEqual([...SCORE_DIMENSIONS].sort());
    expect(Object.values(SCORING.weights).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("calcule le score pondéré dans le code, à partir des niveaux et des faits", () => {
    const outcome = computeScore(input());
    const byName = Object.fromEntries(outcome.dimensions.map((d) => [d.dimension, d.score]));
    // Risque : 1 risque moyen -> 100 - 10. Complétude : 3 champs clés trouvés sur 8.
    expect(byName).toEqual({
      technical_fit: 100,
      eligibility: 100,
      schedule: 100,
      geography: 100,
      budget: 100,
      contractual_risk: 90,
      information_completeness: 38,
    });
    // (30+20+15+10+10)*100 + 10*90 + 5*38 = 9590 -> 96
    expect(outcome).toMatchObject({
      score: 96,
      coverage: 100,
      verdict: "GO",
      confidence: "high",
      provisional: false,
      scoring_version: "scoring-1",
    });
    expect(outcome.reasons.map((r) => r.code)).toEqual(["score_meets_go"]);
  });

  it("convertit chaque niveau selon la configuration", () => {
    const evaluation = {
      ...allStrong(),
      dimensions: [
        level("technical_fit", "partial"),
        level("eligibility", "good", ["REQ-001"]),
        level("schedule", "weak", ["DAT-001"]),
        level("geography", "none", ["SUM-001"]),
        level("budget", "strong", ["SUM-001"]),
      ],
    };
    const outcome = computeScore(input({ evaluation }));
    expect(outcome.dimensions.slice(0, 5).map((d) => d.score)).toEqual([50, 75, 25, 0, 100]);
    // 30*50 + 20*75 + 15*25 + 10*0 + 10*100 + 10*90 + 5*38 = 5465 -> 55
    expect(outcome).toMatchObject({ score: 55, verdict: "CLARIFY" });
    expect(outcome.reasons[0]?.code).toBe("score_in_clarify_range");
  });

  it("une dimension non évaluable ne reçoit jamais 50 : elle sort du calcul et réduit la couverture", () => {
    const evaluation = {
      ...allStrong(),
      dimensions: [
        level("technical_fit", "strong"),
        level("eligibility", "strong", ["REQ-001"]),
        level("schedule", "not_assessable"),
        level("geography", "not_assessable"),
        level("budget", "strong", ["SUM-001"]),
      ],
    };
    const outcome = computeScore(input({ evaluation }));
    const schedule = outcome.dimensions.find((d) => d.dimension === "schedule")!;
    expect(schedule).toMatchObject({ assessable: false, score: null });
    expect(outcome.coverage).toBe(75);
    // (30+20+10)*100 + 10*90 + 5*38 = 7090 / 75 -> 95
    expect(outcome.score).toBe(95);
    expect(outcome.confidence).toBe("medium");
  });

  it("sans critère de l'entreprise : couverture faible, confiance faible, verdict provisoire CLARIFY", () => {
    for (const criteria of [null, emptyCriteria()]) {
      const outcome = computeScore(input({ criteria }));
      expect(outcome).toMatchObject({
        coverage: 15,
        verdict: "CLARIFY",
        confidence: "low",
        provisional: true,
      });
      expect(outcome.reasons[0]?.code).toBe("coverage_insufficient");
      // Le modèle a proposé « strong » partout : sans critère, ces niveaux sont ignorés.
      expect(
        outcome.dimensions.filter((d) => d.method === "model_level").every((d) => !d.assessable),
      ).toBe(true);
    }
  });

  it("un critère absent rend sa seule dimension non évaluable", () => {
    const outcome = computeScore(
      input({ criteria: fullCriteria({ certifications: ["ISO 27001"], geographic_scope: null }) }),
    );
    expect(outcome.dimensions.find((d) => d.dimension === "geography")).toMatchObject({
      assessable: false,
    });
    expect(outcome.coverage).toBe(90);
  });

  it("écarte les faits inexistants ou non vérifiés cités par le modèle", () => {
    const evaluation = {
      ...allStrong(),
      dimensions: [
        level("technical_fit", "strong", ["REQ-777", "REQ-002"]),
        level("eligibility", "strong", ["REQ-001"]),
        level("schedule", "strong", ["DAT-404"]),
        level("geography", "strong", ["SUM-001"]),
        level("budget", "strong", ["SUM-001"]),
      ],
    };
    const outcome = computeScore(input({ evaluation }));
    expect(outcome.dimensions.find((d) => d.dimension === "technical_fit")?.fact_ids).toEqual([
      "REQ-002",
    ]);
    expect(outcome.dimensions.find((d) => d.dimension === "schedule")).toMatchObject({
      assessable: false,
      not_assessable_reason: "Aucun fait vérifié du document ne soutient cette évaluation.",
    });
  });

  it("sans certification obligatoire vérifiée, l'éligibilité est constatée par le code", () => {
    const f = facts().filter((fact) => fact.attributes.category !== "certification");
    const outcome = computeScore(
      input({
        facts: f,
        evaluation: {
          ...allStrong(),
          dimensions: allStrong().dimensions.filter((d) => d.dimension !== "eligibility"),
        },
      }),
    );
    expect(outcome.dimensions.find((d) => d.dimension === "eligibility")).toMatchObject({
      assessable: true,
      score: 100,
      method: "computed",
    });
  });

  const certificationCandidate = (
    overrides: Partial<Evaluation["blocker_candidates"][number]> = {},
  ): Evaluation["blocker_candidates"][number] => ({
    type: "certification_missing",
    fact_id: "REQ-001",
    criterion: "certifications",
    criterion_value: "ISO 9001",
    required_value: "ISO 27001",
    explanation: "Certification exigée non détenue.",
    ...overrides,
  });

  it("blocage confirmé : certification obligatoire, vérifiée, absente des certifications détenues -> NO_GO", () => {
    const outcome = computeScore(
      input({
        criteria: fullCriteria({ certifications: ["ISO 9001"] }),
        evaluation: { ...allStrong(), blocker_candidates: [certificationCandidate()] },
      }),
    );
    expect(outcome.verdict).toBe("NO_GO");
    expect(outcome.blockers).toEqual([
      {
        type: "certification_missing",
        status: "confirmed",
        condition: "Certification obligatoire non détenue : ISO 27001.",
        fact_id: "REQ-001",
        criterion: "certifications",
        criterion_value: "ISO 9001",
        evidence: "Le titulaire doit être certifié ISO 27001.",
        verification_status: "VERIFIED_EXACT",
      },
    ]);
    expect(outcome.reasons).toEqual([
      { code: "blocker_confirmed", detail: "Certification obligatoire non détenue : ISO 27001." },
    ]);
    // Le score reste calculé et affiché : le blocage décide du verdict, pas du score.
    expect(outcome.score).toBeGreaterThan(70);
  });

  it("aucun blocage inventé : certification détenue, non nommée dans le document, fait non vérifié ou critère non saisi", () => {
    const blockersFor = (
      criteria: CriteriaSnapshot | null,
      candidate: Evaluation["blocker_candidates"][number],
      f = facts(),
    ) =>
      computeScore(
        input({
          facts: f,
          criteria,
          evaluation: { ...allStrong(), blocker_candidates: [candidate] },
        }),
      ).blockers;

    // Détenue (écriture différente).
    expect(
      blockersFor(fullCriteria({ certifications: ["iso27001 : 2022"] }), certificationCandidate()),
    ).toEqual([]);
    // Le modèle nomme une certification que le document ne mentionne pas.
    expect(
      blockersFor(fullCriteria(), certificationCandidate({ required_value: "Qualification MASE" })),
    ).toEqual([]);
    // Fait inexistant.
    expect(blockersFor(fullCriteria(), certificationCandidate({ fact_id: "REQ-999" }))).toEqual([]);
    // Certifications non renseignées : on ne sait pas, donc pas de blocage.
    expect(blockersFor(fullCriteria({ certifications: [] }), certificationCandidate())).toEqual([]);
    expect(blockersFor(null, certificationCandidate())).toEqual([]);
    // Fait non vérifié.
    const unverified = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              quote: "Le titulaire doit être certifié ISO 27001 et HDS.",
              source_locator: 2,
              category: "certification",
            }),
          ],
        }),
      ],
      DOC,
    ).facts;
    expect(unverified[0]?.verification_status).toBe("UNVERIFIED");
    expect(blockersFor(fullCriteria(), certificationCandidate(), unverified)).toEqual([]);
  });

  it("une certification demandée sans caractère obligatoire établi n'est qu'un blocage potentiel", () => {
    const f = consolidateFacts(
      [
        extraction({
          requirements: [
            requirement({
              quote: "Le titulaire doit être certifié ISO 27001.",
              source_locator: 2,
              category: "certification",
              obligation: "ambiguous",
            }),
          ],
        }),
      ],
      DOC,
    ).facts;
    const outcome = computeScore(
      input({
        facts: f,
        criteria: fullCriteria(),
        evaluation: {
          ...allStrong(),
          dimensions: [
            level("technical_fit", "strong", ["REQ-001"]),
            level("schedule", "strong", ["REQ-001"]),
            level("geography", "strong", ["REQ-001"]),
            level("budget", "strong", ["REQ-001"]),
          ],
          blocker_candidates: [certificationCandidate()],
        },
      }),
    );
    expect(outcome.blockers).toMatchObject([{ status: "potential" }]);
    expect(outcome.verdict).toBe("CLARIFY");
    expect(outcome.reasons.map((r) => r.code)).toContain("potential_blocker");
  });

  it("secteur exclu : confirmé seulement si le secteur saisi figure dans le fait vérifié", () => {
    const doc = pages("Le marché concerne un site de production d'armement classé.");
    const f = consolidateFacts(
      [
        extraction({
          summary: [
            summaryItem({
              field: "context",
              value: "Site de production d'armement",
              quote: "un site de production d'armement classé",
              source_locator: 1,
            }),
          ],
        }),
      ],
      doc,
    ).facts;
    const candidate = certificationCandidate({
      type: "excluded_sector",
      fact_id: "SUM-001",
      criterion: "excluded_sectors",
      criterion_value: "Armement",
      required_value: "armement",
    });
    const confirmed = computeScore(
      input({ facts: f, evaluation: { ...noEvaluation(), blocker_candidates: [candidate] } }),
    );
    expect(confirmed.blockers).toMatchObject([
      { type: "excluded_sector", status: "confirmed", criterion_value: "Armement" },
    ]);
    expect(confirmed.verdict).toBe("NO_GO");

    const other = computeScore(
      input({
        facts: f,
        criteria: fullCriteria({ excluded_sectors: ["Nucléaire"] }),
        evaluation: { ...noEvaluation(), blocker_candidates: [candidate] },
      }),
    );
    expect(other.blockers).toEqual([]);
  });

  it("délai impossible : établi par le calcul, jamais sur proposition du modèle", () => {
    // 15 mars 2027 - 5 mars 2027 = 10 jours < 15 jours minimum.
    const tooLate = computeScore(input({ today: "2027-03-05" }));
    expect(tooLate.blockers).toMatchObject([
      {
        type: "lead_time_impossible",
        status: "confirmed",
        fact_id: "DAT-001",
        criterion_value: "15",
      },
    ]);
    expect(tooLate.blockers[0]?.condition).toContain("10 jour(s)");
    expect(tooLate.verdict).toBe("NO_GO");

    expect(computeScore(input({ today: "2027-02-01" })).blockers).toEqual([]);
    expect(
      computeScore(
        input({
          today: "2027-03-05",
          criteria: fullCriteria({ certifications: ["ISO 27001"], minimum_lead_time_days: null }),
        }),
      ).blockers,
    ).toEqual([]);
    // Proposé par le modèle mais non établi par le calcul : ignoré.
    const proposed = computeScore(
      input({
        evaluation: {
          ...allStrong(),
          blocker_candidates: [
            certificationCandidate({
              type: "lead_time_impossible",
              fact_id: "DAT-001",
              criterion: "minimum_lead_time_days",
            }),
          ],
        },
      }),
    );
    expect(proposed.blockers).toEqual([]);
    expect(daysBetween("2027-03-05", "2027-03-15")).toBe(10);
  });

  it("incompatibilité géographique ou technique : jamais plus qu'un blocage potentiel", () => {
    const candidate = certificationCandidate({
      type: "geography_incompatible",
      fact_id: "SUM-001",
      criterion: "geographic_scope",
      criterion_value: "France métropolitaine",
      required_value: "Guyane",
      explanation: "Le site est hors de la zone couverte.",
    });
    const outcome = computeScore(
      input({ evaluation: { ...allStrong(), blocker_candidates: [candidate] } }),
    );
    expect(outcome.blockers).toMatchObject([
      { type: "geography_incompatible", status: "potential" },
    ]);
    expect(outcome.verdict).toBe("CLARIFY");
  });

  it("contradiction critique ou information critique manquante : CLARIFY malgré un score élevé", () => {
    const contradiction: Contradiction = {
      id: "CTR-001",
      fact_ids: ["REQ-001", "REQ-002"],
      nature: "Deux délais incompatibles",
      explanation: "e",
      severity: "high",
      confidence: "medium",
      critical: true,
      question: "q",
      detected_by: "rule",
    };
    const withContradiction = computeScore(input({ contradictions: [contradiction] }));
    expect(withContradiction).toMatchObject({ verdict: "CLARIFY", confidence: "medium" });
    expect(withContradiction.reasons).toEqual([
      { code: "critical_contradiction", detail: "Deux délais incompatibles" },
    ]);
    expect(withContradiction.score).toBe(96);

    const missing: MissingInformation = {
      topic: "Date limite de remise",
      why_it_matters: "Non trouvée.",
      critical: true,
      origin: "summary_field",
      field: "submission_deadline",
    };
    expect(computeScore(input({ missingInformation: [missing] })).reasons).toEqual([
      { code: "critical_information_missing", detail: "Date limite de remise" },
    ]);
    // Une contradiction mineure n'empêche pas un GO.
    expect(
      computeScore(
        input({ contradictions: [{ ...contradiction, critical: false, severity: "low" }] }),
      ).verdict,
    ).toBe("GO");
  });

  it("score inférieur à 40 avec une couverture suffisante : NO_GO", () => {
    const evaluation = {
      ...allStrong(),
      dimensions: [
        level("technical_fit", "none"),
        level("eligibility", "weak", ["REQ-001"]),
        level("schedule", "weak", ["DAT-001"]),
        level("geography", "none", ["SUM-001"]),
        level("budget", "weak", ["SUM-001"]),
      ],
    };
    const outcome = computeScore(input({ evaluation }));
    expect(outcome.score).toBeLessThan(40);
    expect(outcome).toMatchObject({ verdict: "NO_GO" });
    expect(outcome.reasons[0]?.code).toBe("score_below_no_go");
  });

  it("applique exactement les seuils de verdict", () => {
    const withScore = (technical: "strong" | "good" | "partial" | "weak" | "none") =>
      computeScore(
        input({
          evaluation: {
            ...allStrong(),
            dimensions: [level("technical_fit", technical), ...allStrong().dimensions.slice(1)],
          },
        }),
      );
    expect(withScore("strong")).toMatchObject({ score: 96, verdict: "GO" });
    expect(withScore("good")).toMatchObject({ score: 88, verdict: "GO" });
    expect(withScore("none")).toMatchObject({ score: 66, verdict: "CLARIFY" });
    expect(SCORING.verdict).toMatchObject({ goThreshold: 70, noGoBelow: 40, minCoverage: 60 });
  });

  it("des citations peu fiables abaissent la confiance", () => {
    const outcome = computeScore(
      input({
        citations: {
          produced: 10,
          exact: 5,
          normalized: 0,
          neighbor: 0,
          rejected: 5,
          verified_rate: 0.5,
        },
      }),
    );
    expect(outcome.confidence).toBe("low");
  });

  it("le risque contractuel est calculé depuis les risques vérifiés, sans descendre sous zéro", () => {
    const doc = pages(
      Array.from(
        { length: 6 },
        (_, i) => `Clause ${i + 1} : pénalité forte numéro ${i + 1} applicable sans plafond.`,
      ).join(" "),
    );
    const f = consolidateFacts(
      [
        extraction({
          risks: Array.from({ length: 6 }, (_, i) =>
            risk({
              title: `Risque ${i + 1}`,
              quote: `pénalité forte numéro ${i + 1} applicable sans plafond`,
              source_locator: 1,
              severity: "high",
            }),
          ),
        }),
      ],
      doc,
    ).facts;
    expect(f).toHaveLength(6);
    const outcome = computeScore(input({ facts: f, evaluation: noEvaluation() }));
    expect(outcome.dimensions.find((d) => d.dimension === "contractual_risk")).toMatchObject({
      score: 0,
      method: "computed",
    });
  });

  it("identifie les critères réellement renseignés", () => {
    expect([...providedCriteria(null)]).toEqual([]);
    expect([...providedCriteria(emptyCriteria())]).toEqual([]);
    expect(
      [
        ...providedCriteria({
          ...emptyCriteria(),
          expertise: ["  "],
          minimum_lead_time_days: 0,
          geographic_scope: "France",
        }),
      ].sort(),
    ).toEqual(["geographic_scope", "minimum_lead_time_days"]);
  });

  it("le calcul est reproductible : mêmes entrées, même résultat", () => {
    expect(computeScore(input())).toEqual(computeScore(input()));
  });
});
