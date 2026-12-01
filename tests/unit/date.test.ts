import { describe, expect, it } from "vitest";
import { formatDateFr, formatDateTimeFr, toUtcIso } from "@/lib/format/date";

describe("format des dates", () => {
  it("affiche le mois en toutes lettres : le 3 février ne peut pas être lu comme le 2 mars", () => {
    expect(formatDateFr("2027-02-03T12:00:00Z")).toBe("3 février 2027");
  });

  it("convertit l'UTC stocké vers l'heure de Paris, été comme hiver", () => {
    expect(formatDateTimeFr("2027-01-15T13:05:00Z")).toBe(
      "15 janvier 2027 à 14:05 (heure de Paris)",
    );
    expect(formatDateTimeFr("2027-07-15T13:05:00Z")).toBe(
      "15 juillet 2027 à 15:05 (heure de Paris)",
    );
  });

  it("change de jour quand le fuseau l'impose", () => {
    expect(formatDateFr("2026-12-31T23:30:00Z")).toBe("1 janvier 2027");
  });

  it("accepte un objet Date et signale une date invalide sans lever d'erreur", () => {
    expect(formatDateFr(new Date("2027-03-01T08:00:00Z"))).toBe("1 mars 2027");
    expect(formatDateFr("n'importe quoi")).toBe("Date inconnue");
    expect(formatDateTimeFr("")).toBe("Date inconnue");
  });

  it("produit un horodatage UTC ISO 8601 pour le stockage", () => {
    expect(toUtcIso("2027-02-03T15:00:00+01:00")).toBe("2027-02-03T14:00:00.000Z");
    expect(toUtcIso("invalide")).toBeNull();
  });
});
