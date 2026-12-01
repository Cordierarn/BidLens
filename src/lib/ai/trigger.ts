import "server-only";
import { readPublicEnv } from "@/lib/env/public";
import { logger } from "@/lib/logger";
import { workerSecret } from "./deps";

export const WORKER_ROUTE = "/api/internal/worker";

/**
 * Demande une nouvelle invocation de l'exécutant, sans en attendre la fin. Utilisé quand une
 * invocation a épuisé son budget de temps. Sans secret configuré, rien n'est fait : le
 * déclencheur périodique de la base reprendra le travail.
 */
export async function triggerWorker(): Promise<boolean> {
  const secret = workerSecret();
  const env = readPublicEnv();
  if (!secret || !env.ok) return false;
  try {
    // Délai court : on attend seulement que la requête soit acceptée, pas le traitement.
    await fetch(`${env.value.siteUrl}${WORKER_ROUTE}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(3_000),
    });
    return true;
  } catch (error) {
    if ((error as { name?: string }).name === "TimeoutError") return true;
    logger.warn("worker_trigger_failed", {}, error);
    return false;
  }
}
