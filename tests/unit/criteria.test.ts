import { describe, expect, it } from "vitest";
import { criteriaSchema, parseList } from "@/lib/criteria/schema";

const base = {
  expertise: "",
  certifications: "",
  technologies: "",
  excluded_sectors: "",
  geographic_scope: "",
  minimum_budget: "",
  maximum_budget: "",
  capacity_notes: "",
  minimum_lead_time_days: "",
};

describe("saisie des critères d'entreprise", () => {
  it("découpe une liste, retire les vides et les doublons sans tenir compte de la casse", () => {
    expect(parseList("ISO 9001\n  iso 9001 \nISO 27001; MASE,  ")).toEqual([
      "ISO 9001",
      "ISO 27001",
      "MASE",
    ]);
    expect(parseList(undefined)).toEqual([]);
  });

  it("accepte un formulaire vide : tous les critères sont facultatifs", () => {
    const parsed = criteriaSchema.parse(base);
    expect(parsed).toEqual({
      expertise: [],
      certifications: [],
      technologies: [],
      excluded_sectors: [],
      geographic_scope: null,
      minimum_budget: null,
      maximum_budget: null,
      capacity_notes: null,
      minimum_lead_time_days: null,
    });
  });

  it("lit les nombres saisis à la française", () => {
    const parsed = criteriaSchema.parse({
      ...base,
      minimum_budget: "20 000,50",
      maximum_budget: "300000",
      minimum_lead_time_days: "15",
    });
    expect(parsed.minimum_budget).toBe(20000.5);
    expect(parsed.maximum_budget).toBe(300000);
    expect(parsed.minimum_lead_time_days).toBe(15);
  });

  it("refuse un budget incohérent, un nombre négatif ou non numérique, un délai non entier", () => {
    expect(
      criteriaSchema.safeParse({ ...base, minimum_budget: "500", maximum_budget: "100" }).success,
    ).toBe(false);
    expect(criteriaSchema.safeParse({ ...base, minimum_budget: "-1" }).success).toBe(false);
    expect(criteriaSchema.safeParse({ ...base, maximum_budget: "beaucoup" }).success).toBe(false);
    expect(criteriaSchema.safeParse({ ...base, minimum_lead_time_days: "2,5" }).success).toBe(
      false,
    );
    expect(criteriaSchema.safeParse({ ...base, minimum_lead_time_days: "4000" }).success).toBe(
      false,
    );
  });

  it("applique les mêmes bornes que la base : taille des listes et des valeurs", () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `Expertise ${i}`).join("\n");
    expect(criteriaSchema.safeParse({ ...base, expertise: tooMany }).success).toBe(false);
    expect(criteriaSchema.safeParse({ ...base, certifications: "x".repeat(121) }).success).toBe(
      false,
    );
    expect(criteriaSchema.safeParse({ ...base, geographic_scope: "x".repeat(501) }).success).toBe(
      false,
    );
    expect(
      criteriaSchema.safeParse({
        ...base,
        technologies: Array.from({ length: 100 }, (_, i) => `T${i}`).join("\n"),
      }).success,
    ).toBe(true);
  });
});
