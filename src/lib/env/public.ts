import { ConfigError } from "@/lib/errors/app-error";
import { parsePublicEnv, type EnvResult, type PublicEnv } from "./parse";

/**
 * Variables publiques (exposées au navigateur). Elles doivent être référencées littéralement
 * pour être intégrées au bundle client par Next.js.
 */
export function readPublicEnv(): EnvResult<PublicEnv> {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
}

export function requirePublicEnv(): PublicEnv {
  const result = readPublicEnv();
  if (!result.ok) throw new ConfigError(result.issues);
  return result.value;
}
