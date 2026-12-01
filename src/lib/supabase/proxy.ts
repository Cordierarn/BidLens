import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { readPublicEnv } from "@/lib/env/public";
import { isGuestOnlyPath, isProtectedPath, routes } from "@/lib/routes";

/**
 * Rafraîchit la session Supabase et applique les redirections d'accès.
 *
 * Il s'agit d'un premier filtre : l'autorisation fait foi côté serveur, dans les layouts,
 * actions et routes (`requireUser`), au plus près des données.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const env = readPublicEnv();
  if (!env.ok) {
    // Configuration absente : on laisse passer, les layouts affichent l'erreur de configuration.
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.value.supabaseUrl, env.value.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        // En-têtes anti-cache fournis par la bibliothèque : une réponse qui pose des cookies
        // de session ne doit jamais être mise en cache par un intermédiaire.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // Vérifie la signature du jeton (et rafraîchit la session si nécessaire).
  let isAuthenticated = false;
  try {
    const { data } = await supabase.auth.getClaims();
    isAuthenticated = Boolean(data?.claims?.sub);
  } catch {
    isAuthenticated = false;
  }

  const { pathname, search } = request.nextUrl;

  const redirectTo = (path: string, params?: Record<string, string>) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    const redirect = NextResponse.redirect(url);
    // Conserve les cookies de session éventuellement rafraîchis.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  };

  if (!isAuthenticated && isProtectedPath(pathname)) {
    return redirectTo(routes.login, { next: `${pathname}${search}` });
  }
  if (isAuthenticated && isGuestOnlyPath(pathname)) {
    return redirectTo(routes.dashboard);
  }
  return response;
}
