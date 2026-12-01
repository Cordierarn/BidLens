"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Play, RotateCw, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  confirmAnalysisRequest,
  deleteAnalysisRequest,
  launchAnalysisRequest,
  retryAnalysisRequest,
} from "@/lib/analyses/client";
import type { AnalysisStatus } from "@/lib/analysis/status";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

const t = fr.analyses.actions;

type Props = {
  analysisId: string;
  status: AnalysisStatus;
  retryable: boolean;
  /** L'analyse IA peut être lancée (document prêt) ou relancée (échec de l'analyse). */
  canAnalyze?: boolean;
};

type Kind = "delete" | "retry" | "resume" | "analyze";

export function AnalysisActions({ analysisId, status, retryable, canAnalyze = false }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Tant qu'un traitement est en cours, la page se met à jour d'elle-même. L'état affiché
  // est relu en base : fermer puis rouvrir la page ne change rien au traitement.
  const inProgress = status === "extracting" || status === "analyzing";
  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(timer);
  }, [inProgress, router]);

  const run = async (kind: Kind) => {
    if (kind === "delete" && !window.confirm(t.deleteConfirm)) return;
    setBusy(kind);
    setError(null);
    try {
      if (kind === "delete") {
        try {
          await deleteAnalysisRequest(analysisId, fr.errors.unexpected);
        } catch (failure) {
          // Déjà supprimée (double clic, autre onglet) : l'objectif est atteint.
          if (!(failure instanceof ApiError && failure.code === "analysis_not_found"))
            throw failure;
        }
        router.push(routes.dashboard);
        router.refresh();
        return;
      }
      if (kind === "analyze") await launchAnalysisRequest(analysisId, fr.errors.unexpected);
      else if (kind === "retry") await retryAnalysisRequest(analysisId, fr.errors.unexpected);
      else await confirmAnalysisRequest(analysisId, fr.errors.unexpected);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : fr.errors.unexpected);
    } finally {
      setBusy(null);
    }
  };

  const canResume = status === "pending_upload" || status === "uploaded";

  return (
    <div className="no-print flex flex-col gap-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap gap-3">
        {canAnalyze ? (
          <Button onClick={() => run("analyze")} disabled={busy !== null} data-action="analyze">
            {busy === "analyze" ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Play aria-hidden="true" className="size-4" />
            )}
            {busy === "analyze"
              ? fr.report.launching
              : status === "failed"
                ? fr.report.relaunch
                : fr.report.launch}
          </Button>
        ) : null}
        {canResume ? (
          <Button onClick={() => run("resume")} disabled={busy !== null}>
            {busy === "resume" ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : null}
            {t.resume}
          </Button>
        ) : null}
        {retryable ? (
          <Button onClick={() => run("retry")} disabled={busy !== null}>
            {busy === "retry" ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <RotateCw aria-hidden="true" className="size-4" />
            )}
            {busy === "retry" ? t.retrying : t.retry}
          </Button>
        ) : null}
        <Button variant="danger" onClick={() => run("delete")} disabled={busy !== null}>
          <Trash2 aria-hidden="true" className="size-4" />
          {busy === "delete" ? t.deleting : t.delete}
        </Button>
      </div>
    </div>
  );
}
