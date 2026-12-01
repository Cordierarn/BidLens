import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { readPublicEnv } from "@/lib/env/public";
import { routes } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string;
};

/**
 * Utilisateur courant, vérifié auprès du serveur d'authentification (et non simplement lu
 * dans le cookie). Mémoïsé pour la durée de la requête.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Sans configuration valide, personne n'est authentifié : les layouts affichent l'erreur.
  if (!readPublicEnv().ok) return null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? "" };
});

/** À appeler dans tout layout, action ou route privée : redirige vers la connexion sinon. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(routes.login);
  return user;
}
