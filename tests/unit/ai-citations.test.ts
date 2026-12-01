import { describe, expect, it } from "vitest";
import {
  AnalysisTooLargeError,
  estimateTokens,
  planBatches,
  segmentsOfBatch,
} from "@/lib/ai/batching";
import {
  bestStatus,
  citationStats,
  normalizeForMatch,
  SegmentIndex,
  verifyCitation,
  verifySource,
} from "@/lib/ai/citations";
import { addUsage, estimateCost, ZERO_USAGE } from "@/lib/ai/cost";
import type { Segment } from "@/lib/ai/types";
import { PRICING_VERSION } from "@/lib/config/pricing";

const cp = (...codes: number[]) => codes.map((c) => String.fromCodePoint(c)).join("");
const APOSTROPHE = cp(0x2019);
const NBSP = cp(0xa0);
const EM_DASH = cp(0x2014);
const OPEN_QUOTE = cp(0xab);
const CLOSE_QUOTE = cp(0xbb);

const segments: Segment[] = [
  {
    number: 1,
    text: "Article 1 - Objet. Le présent marché porte sur la modernisation de la supervision.",
  },
  {
    number: 2,
    text: `Le titulaire doit fournir une attestation d${APOSTROPHE}assurance avant le démarrage.\nLe délai d'exécution est de douze semaines.`,
  },
  {
    number: 3,
    text: `Pénalités : 500${NBSP}euros par jour de retard ${EM_DASH} plafonnées à 10 %. ${OPEN_QUOTE}${NBSP}Livraison sous 12 semaines${NBSP}${CLOSE_QUOTE}. Le titu-\nlaire remet un dossier.`,
  },
  { number: 4, text: "La recette est prononcée après essais sur site, dans un délai de" },
  { number: 5, text: "trente jours à compter de la livraison complète des équipements." },
];
const index = () => new SegmentIndex(segments);

describe("vérification des citations", () => {
  it("VERIFIED_EXACT : l'extrait figure à l'identique au repère annoncé", () => {
    expect(verifyCitation(index(), 1, "modernisation de la supervision")).toEqual({
      status: "VERIFIED_EXACT",
      method: "exact",
      matched_locator: null,
    });
  });

  it("VERIFIED_NORMALIZED : seules la typographie, la casse et les espaces diffèrent", () => {
    const cases: [number, string][] = [
      [2, "le titulaire doit fournir une attestation d'assurance"], // casse et apostrophe droite
      [2, "attestation   d'assurance\tavant le démarrage"], // espaces
      [3, "500 euros par jour de retard - plafonnées à 10 %"], // espace insécable et tiret long
      [3, '"Livraison sous 12 semaines"'], // guillemets français
      [3, "Le titulaire remet un dossier"], // mot coupé en fin de ligne
      [2, "avant le démarrage. Le délai d'exécution est de douze semaines"], // saut de ligne
    ];
    for (const [locator, quote] of cases) {
      expect(verifyCitation(index(), locator, quote), quote).toMatchObject({
        status: "VERIFIED_NORMALIZED",
        method: "normalized",
      });
    }
  });

  it("VERIFIED_NEIGHBOR : l'extrait est sur un repère directement adjacent", () => {
    expect(verifyCitation(index(), 2, "modernisation de la supervision")).toEqual({
      status: "VERIFIED_NEIGHBOR",
      method: "neighbor_exact",
      matched_locator: 1,
    });
    expect(
      verifyCitation(index(), 1, "le titulaire doit fournir une attestation d'assurance"),
    ).toEqual({
      status: "VERIFIED_NEIGHBOR",
      method: "neighbor_normalized",
      matched_locator: 2,
    });
  });

  it("VERIFIED_NEIGHBOR : passage à cheval sur deux repères consécutifs", () => {
    expect(
      verifyCitation(index(), 4, "dans un délai de trente jours à compter de la livraison"),
    ).toEqual({
      status: "VERIFIED_NEIGHBOR",
      method: "neighbor_span",
      matched_locator: 4,
    });
  });

  it("UNVERIFIED : extrait absent, reformulé, tronqué par des points de suspension ou trop éloigné", () => {
    const rejected: [number, string][] = [
      [2, "Le titulaire doit fournir une certification ISO 27001"], // inventé
      [2, "Le titulaire devra fournir une attestation d'assurance"], // reformulé
      [2, "Le titulaire doit fournir ... avant le démarrage"], // élision
      [2, "Le délai d'exécution est de huit semaines"], // nombre modifié
      [4, "modernisation de la supervision"], // trois repères plus loin
      [3, "Livraison sous 12 jours"], // unité modifiée
    ];
    for (const [locator, quote] of rejected) {
      expect(verifyCitation(index(), locator, quote), quote).toEqual({
        status: "UNVERIFIED",
        method: "not_found",
        matched_locator: null,
      });
    }
  });

  it("UNVERIFIED : extrait trop court pour être une preuve, ou repère inexistant", () => {
    expect(verifyCitation(index(), 1, "Objet")).toMatchObject({
      status: "UNVERIFIED",
      method: "quote_too_short",
    });
    expect(verifyCitation(index(), 1, "  le   ")).toMatchObject({
      status: "UNVERIFIED",
      method: "quote_too_short",
    });
    expect(verifyCitation(index(), 99, "modernisation de la supervision")).toMatchObject({
      status: "UNVERIFIED",
      method: "locator_unknown",
    });
  });

  it("la normalisation ne change aucun mot ni aucun chiffre", () => {
    expect(normalizeForMatch(`  L${APOSTROPHE}Offre${NBSP}${EM_DASH} 12${NBSP}%  `)).toBe(
      "l'offre - 12 %",
    );
    expect(normalizeForMatch("douze semaines")).not.toBe(normalizeForMatch("douze semaine"));
  });

  it("le statut d'un fait est celui de sa meilleure source ; sans source il est non vérifié", () => {
    const exact = verifySource(index(), 1, "modernisation de la supervision");
    const missing = verifySource(index(), 1, "une phrase qui ne figure nulle part");
    expect(bestStatus([missing, exact])).toBe("VERIFIED_EXACT");
    expect(bestStatus([missing])).toBe("UNVERIFIED");
    expect(bestStatus([])).toBe("UNVERIFIED");
  });

  it("mesure les citations produites, exactes, normalisées, voisines et rejetées", () => {
    const sources = [
      verifySource(index(), 1, "modernisation de la supervision"),
      verifySource(index(), 2, "le titulaire doit fournir une attestation d'assurance"),
      verifySource(index(), 2, "modernisation de la supervision"),
      verifySource(index(), 2, "une phrase qui ne figure nulle part"),
    ];
    expect(citationStats(sources)).toEqual({
      produced: 4,
      exact: 1,
      normalized: 1,
      neighbor: 1,
      rejected: 1,
      verified_rate: 0.75,
    });
    expect(citationStats([])).toMatchObject({ produced: 0, verified_rate: 1 });
  });
});

describe("découpage en lots et budget de tokens", () => {
  const limits = {
    targetBatchInputTokens: 100,
    maxCallInputTokens: 150,
    maxBatches: 3,
    maxTotalInputTokens: 400,
    estimatedCharsPerToken: 4,
  };
  const page = (number: number, tokens: number): Segment => ({
    number,
    text: "x".repeat(tokens * 4),
  });

  it("estime les tokens par excès", () => {
    expect(estimateTokens("abcde", 4)).toBe(2);
    expect(estimateTokens("", 4)).toBe(0);
  });

  it("un document court tient dans un seul appel", () => {
    const plan = planBatches([page(1, 30), page(2, 30)], limits);
    expect(plan).toEqual({
      strategy: "single_call",
      batches: [{ index: 1, from: 1, to: 2, segmentCount: 2, estimatedTokens: 60 }],
      estimatedTotalTokens: 60,
    });
  });

  it("un document long est découpé en lots consécutifs, sans couper ni perdre de segment", () => {
    const pages = [page(1, 60), page(2, 60), page(3, 30), page(4, 80), page(5, 10)];
    const plan = planBatches(pages, limits);
    expect(plan.strategy).toBe("batched");
    expect(plan.batches.map((b) => [b.from, b.to, b.estimatedTokens])).toEqual([
      [1, 1, 60],
      [2, 3, 90],
      [4, 5, 90],
    ]);
    expect(plan.batches.flatMap((b) => segmentsOfBatch(pages, b).map((s) => s.number))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(plan.batches.every((b) => b.estimatedTokens <= limits.targetBatchInputTokens)).toBe(
      true,
    );
  });

  it("est déterministe", () => {
    const pages = Array.from({ length: 9 }, (_, i) => page(i + 1, 35));
    expect(planBatches(pages, { ...limits, maxBatches: 10 })).toEqual(
      planBatches(pages, { ...limits, maxBatches: 10 }),
    );
  });

  it("refuse un document trop volumineux au lieu de le tronquer", () => {
    const reason = (run: () => unknown) => {
      try {
        run();
        return "accepté";
      } catch (error) {
        return error instanceof AnalysisTooLargeError ? error.reason : "autre";
      }
    };
    expect(reason(() => planBatches([page(1, 151)], limits))).toBe("segment_too_large");
    expect(
      reason(() => planBatches([page(1, 90), page(2, 90), page(3, 90), page(4, 90)], limits)),
    ).toBe("too_many_batches");
    expect(
      reason(() =>
        planBatches([page(1, 100), page(2, 100), page(3, 100)], {
          ...limits,
          maxTotalInputTokens: 250,
        }),
      ),
    ).toBe("total_budget_exceeded");
  });

  it("un document vide ne produit aucun lot", () => {
    expect(planBatches([], limits)).toEqual({
      strategy: "single_call",
      batches: [],
      estimatedTotalTokens: 0,
    });
  });
});

describe("estimation du coût", () => {
  const pricing = { "modele-a": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2 } };

  it("calcule le coût à partir des tokens réellement consommés", () => {
    const usage = {
      inputTokens: 40_000,
      outputTokens: 6_000,
      cacheReadInputTokens: 10_000,
      cacheCreationInputTokens: 0,
    };
    expect(estimateCost("modele-a", usage, pricing)).toEqual({
      usd: 0.142,
      pricingVersion: PRICING_VERSION,
      unknownReason: null,
    });
    expect(estimateCost("modele-a", ZERO_USAGE, pricing).usd).toBe(0);
  });

  it("n'invente aucun coût pour un modèle ou un tarif inconnu", () => {
    const usage = {
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    expect(estimateCost("modele-inconnu", usage, pricing)).toMatchObject({
      usd: null,
      unknownReason: "model_not_in_pricing",
    });
    expect(
      estimateCost("modele-a", { ...usage, cacheCreationInputTokens: 500 }, pricing),
    ).toMatchObject({
      usd: null,
      unknownReason: "cache_price_unknown",
    });
  });

  it("additionne les consommations", () => {
    const a = {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadInputTokens: 3,
      cacheCreationInputTokens: 4,
    };
    expect(addUsage(a, a)).toEqual({
      inputTokens: 2,
      outputTokens: 4,
      cacheReadInputTokens: 6,
      cacheCreationInputTokens: 8,
    });
  });
});
