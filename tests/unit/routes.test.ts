import { describe, expect, it } from "vitest";
import { isGuestOnlyPath, isProtectedPath, routes, safeRedirectPath } from "@/lib/routes";

describe("safeRedirectPath", () => {
  it("accepte un chemin interne, avec paramètres", () => {
    expect(safeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(safeRedirectPath("/analyses/123?tab=risques")).toBe("/analyses/123?tab=risques");
  });

  it("renvoie la destination par défaut pour toute valeur externe ou ambiguë", () => {
    const hostile = [
      "https://malveillant.test/",
      "//malveillant.test/x",
      "/\\malveillant.test",
      "\\\\malveillant.test",
      "javascript:alert(1)",
      "dashboard",
      "",
      " /dashboard",
      "/dash\nboard",
      `/${"a".repeat(600)}`,
      null,
      undefined,
      42,
      ["/dashboard"],
    ];
    for (const value of hostile) {
      expect(safeRedirectPath(value), String(value)).toBe(routes.dashboard);
    }
  });

  it("neutralise les remontées de chemin et ignore le fragment", () => {
    expect(safeRedirectPath("/a/../../dashboard#x")).toBe("/dashboard");
  });

  it("respecte la destination de repli fournie", () => {
    expect(safeRedirectPath("https://malveillant.test", routes.home)).toBe(routes.home);
  });
});

describe("classification des chemins", () => {
  it("protège les espaces privés et leurs sous-chemins", () => {
    for (const path of ["/dashboard", "/dashboard/", "/analyses/abc", "/settings/criteria"]) {
      expect(isProtectedPath(path), path).toBe(true);
    }
  });

  it("ne protège pas les pages publiques ni les préfixes ressemblants", () => {
    for (const path of [
      "/",
      "/login",
      "/signup",
      "/auth/confirm",
      "/dashboards",
      "/analyses-demo",
    ]) {
      expect(isProtectedPath(path), path).toBe(false);
    }
  });

  it("réserve connexion, inscription et mot de passe oublié aux visiteurs", () => {
    expect(isGuestOnlyPath("/login")).toBe(true);
    expect(isGuestOnlyPath("/signup")).toBe(true);
    expect(isGuestOnlyPath("/forgot-password")).toBe(true);
    // Une session de réinitialisation doit pouvoir atteindre ces pages.
    expect(isGuestOnlyPath("/reset-password")).toBe(false);
    expect(isGuestOnlyPath("/auth/confirm")).toBe(false);
  });
});
