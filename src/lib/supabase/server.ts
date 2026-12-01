import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { requirePublicEnv } from "@/lib/env/public";

/**
 * Client Supabase côté serveur, agissant au nom de l'utilisateur connecté (clé publique +
 * session portée par les cookies). Soumis à la RLS. Un nouveau client par requête.
 */
export async function createSupabaseServerClient() {
  const env = requirePublicEnv();
  const cookieStore = await cookies();

  return createServerClient(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Appelé depuis un Server Component : l'écriture de cookies y est impossible.
          // Sans conséquence, le proxy (src/proxy.ts) rafraîchit la session à chaque requête.
        }
      },
    },
  });
}
