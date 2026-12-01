import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requirePublicEnv } from "@/lib/env/public";
import { requireServerEnv } from "@/lib/env/server";

/**
 * Client Supabase administrateur (clé secrète) : CONTOURNE la RLS.
 *
 * Règles d'usage :
 *   - serveur uniquement (`server-only` interdit tout import depuis un composant client) ;
 *   - toujours après avoir identifié l'utilisateur et vérifié qu'il est propriétaire de la
 *     ressource visée ;
 *   - jamais de session persistée, jamais transmis ni sérialisé vers le navigateur.
 */
export function createSupabaseAdminClient() {
  const publicEnv = requirePublicEnv();
  const serverEnv = requireServerEnv();

  return createClient(publicEnv.supabaseUrl, serverEnv.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
