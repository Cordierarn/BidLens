/** Chemins de l'application, centralisés. */
export const routes = {
  home: "/",
  login: "/login",
  signup: "/signup",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  authConfirm: "/auth/confirm",
  dashboard: "/dashboard",
  newAnalysis: "/analyses/new",
  criteria: "/settings/criteria",
} as const;

export function analysisPath(id: string): string {
  return `/analyses/${id}`;
}

/** Espaces privés : toute route sous ces préfixes exige une session. */
export const PROTECTED_PREFIXES = ["/dashboard", "/analyses", "/settings"] as const;

/** Pages réservées aux visiteurs non connectés. */
export const GUEST_ONLY_PATHS: readonly string[] = [
  routes.login,
  routes.signup,
  routes.forgotPassword,
];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isGuestOnlyPath(pathname: string): boolean {
  return GUEST_ONLY_PATHS.includes(pathname);
}

const INTERNAL_BASE = "http://internal.invalid";

/**
 * Valide une destination de redirection fournie par l'utilisateur (paramètre `next`).
 * N'accepte qu'un chemin interne ; toute URL absolue ou ambiguë renvoie `fallback`.
 */
export function safeRedirectPath(next: unknown, fallback: string = routes.dashboard): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (/[\\\x00-\x1f]/.test(next)) return fallback;
  try {
    const url = new URL(next, INTERNAL_BASE);
    if (url.origin !== INTERNAL_BASE) return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}
