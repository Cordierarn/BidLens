"use client";

import { createBrowserClient } from "@supabase/ssr";
import { requirePublicEnv } from "@/lib/env/public";

/**
 * Client Supabase pour le navigateur. N'utilise que la clé publique : toutes les lectures
 * sont filtrées par la RLS, et aucune écriture sensible n'est possible depuis ce client.
 */
export function createSupabaseBrowserClient() {
  const env = requirePublicEnv();
  return createBrowserClient(env.supabaseUrl, env.supabasePublishableKey);
}
