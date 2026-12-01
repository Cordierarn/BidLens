"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, RotateCw, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  confirmAnalysisRequest,
  deleteAnalysisRequest,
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
};

export function AnalysisActions({ analysisId, status, retryable }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<"delete" | "retry" | "resume" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Tant qu'un traitement est en cours, la page se met à jour d'elle-même.
  const inProgress = status === "extracting";
  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(timer);
  }, [inProgress, router]);

  const run = async (kind: "delete" | "retry" | "resume") => {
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
      if (kind === "retry") await retryAnalysisRequest(analysisId, fr.errors.unexpected);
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
