import type { Metadata } from "next";
import Link from "next/link";
import { UploadFlow } from "@/components/analyses/upload-flow";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { getQuota } from "@/lib/analyses/service";
import { requireUser } from "@/lib/auth/session";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: fr.analyses.newTitle };

const t = fr.analyses;

export default async function NewAnalysisPage() {
  const user = await requireUser();
  const deps = getAnalysisDeps();
  const quota = await getQuota(deps, user.id);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t.newIntro}</p>
      </div>

      {quota.exhausted ? (
        <>
          <Alert tone="warning">{t.quotaExhausted}</Alert>
          <Link
            href={routes.dashboard}
            className={buttonClasses({ variant: "secondary", className: "self-start" })}
          >
            {t.actions.backToDashboard}
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">
              {quota.remaining} / {quota.limit}
            </span>{" "}
            {t.quotaRemaining}. {t.quotaRule}
          </p>
          <UploadFlow maxBytes={deps.limits.maxUploadBytes} />
        </>
      )}
    </div>
  );
}
