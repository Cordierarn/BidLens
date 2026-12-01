import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { aiConfigurationIssues, getWorkerDeps, workerSecret } from "@/lib/ai/deps";
import { triggerWorker } from "@/lib/ai/trigger";
import { runWorker } from "@/lib/ai/worker";
import { logger } from "@/lib/logger";

export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "private, no-store" };

function authorized(request: NextRequest): boolean {
  const secret = workerSecret();
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Route interne de traitement des analyses en attente.
 *
 * Elle n'est liée à aucune session utilisateur : elle est appelée par le déclencheur
 * périodique de la base (pg_cron + pg_net) ou par une invocation précédente, et protégée par
 * un secret partagé (WORKER_SECRET). La réponse est immédiate ; le traitement se poursuit
 * après elle, pour ne pas faire attendre l'appelant.
 */
export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: { code: "worker_unauthorized" } },
      { status: 401, headers: NO_STORE },
    );
  }
  if (aiConfigurationIssues().length > 0) {
    return NextResponse.json(
      { error: { code: "ai_not_configured" } },
      { status: 503, headers: NO_STORE },
    );
  }

  after(async () => {
    try {
      const report = await runWorker(getWorkerDeps());
      logger.info("worker_run", { jobs: report.jobs.length, moreWork: report.moreWork });
      if (report.moreWork) await triggerWorker();
    } catch (error) {
      logger.error("worker_run_failed", {}, error);
    }
  });

  return NextResponse.json({ accepted: true }, { status: 202, headers: NO_STORE });
}
