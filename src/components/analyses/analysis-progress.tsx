import { Check, LoaderCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { AnalysisJobStage, AnalysisJobStatus } from "@/lib/analysis/status";
import { fr } from "@/lib/i18n/fr";
import { progressStep, stepStates } from "@/lib/report/model";
import { cn } from "@/lib/utils";

const t = fr.report;

/**
 * État réel du traitement, lu en base à chaque affichage : aucune estimation, aucun
 * pourcentage. La page peut être fermée et rouverte sans rien perdre.
 */
export function AnalysisProgress({
  job,
}: {
  job: { status: AnalysisJobStatus; stage: AnalysisJobStage } | null;
}) {
  const steps = stepStates(progressStep(job));
  return (
    <Card className="flex flex-col gap-4" role="status" aria-live="polite">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{t.inProgressTitle}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t.inProgressBody}</p>
      </div>
      <ol className="flex flex-col gap-2">
        {steps.map(({ step, state }) => (
          <li
            key={step}
            data-step={step}
            data-state={state}
            aria-current={state === "active" ? "step" : undefined}
            className={cn(
              "flex items-center gap-3 text-sm",
              state === "pending" ? "text-muted-foreground" : "text-foreground",
              state === "active" ? "font-semibold" : "",
            )}
          >
            <span className="flex size-5 items-center justify-center">
              {state === "done" ? (
                <Check aria-hidden="true" className="size-4 text-success" />
              ) : state === "active" ? (
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-primary" />
              ) : (
                <span aria-hidden="true" className="size-2 rounded-full bg-border-strong" />
              )}
            </span>
            {t.stages[step]}
          </li>
        ))}
      </ol>
    </Card>
  );
}
