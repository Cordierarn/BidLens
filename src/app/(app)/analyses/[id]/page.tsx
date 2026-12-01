import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AnalysisActions } from "@/components/analyses/analysis-actions";
import { StatusBadge } from "@/components/analyses/status-badge";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { ANALYSIS_COLUMNS, toAnalysisView, type AnalysisRow } from "@/lib/analyses/types";
import { isUuid } from "@/lib/api/respond";
import { requireUser } from "@/lib/auth/session";
import { formatFileSize } from "@/lib/documents/filename";
import { summarizeQuality } from "@/lib/documents/quality";
import type { ExtractionQuality } from "@/lib/documents/text";
import { formatDateTimeFr, toUtcIso } from "@/lib/format/date";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: fr.analyses.technical.title };

const t = fr.analyses;
const PREVIEW_SEGMENTS = 3;
const PREVIEW_CHARS = 1200;

const QUALITY_TONES: Record<ExtractionQuality, "success" | "warning" | "danger" | "neutral"> = {
  good: "success",
  partial: "warning",
  poor: "danger",
  empty: "neutral",
};

type PageRow = {
  page_number: number;
  extracted_text: string;
  extraction_quality: ExtractionQuality;
};

/**
 * Écran technique provisoire (Phase 2). Les données sont lues avec la session de
 * l'utilisateur : la RLS garantit qu'il ne peut s'agir que de ses propres documents.
 */
export default async function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: row } = await supabase
    .from("analyses")
    .select(ANALYSIS_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (!row) notFound();
  const analysis = toAnalysisView(row as unknown as AnalysisRow);
  const extracted = analysis.status === "extracted";

  let preview: PageRow[] = [];
  let qualities: ExtractionQuality[] = [];
  if (extracted) {
    const [previewResult, qualityResult] = await Promise.all([
      supabase
        .from("document_pages")
        .select("page_number, extracted_text, extraction_quality")
        .eq("analysis_id", id)
        .order("page_number")
        .limit(PREVIEW_SEGMENTS),
      supabase.from("document_pages").select("extraction_quality").eq("analysis_id", id),
    ]);
    preview = (previewResult.data ?? []) as PageRow[];
    qualities = ((qualityResult.data ?? []) as { extraction_quality: ExtractionQuality }[]).map(
      (page) => page.extraction_quality,
    );
  }
  const quality = summarizeQuality(qualities);
  const weakSegments = quality.counts.poor + quality.counts.empty;
  const isSection = analysis.locatorType === "section";
  const locatorLabel = isSection ? t.technical.section : t.technical.page;

  const facts: [string, React.ReactNode][] = [
    [t.technical.document, analysis.originalFilename],
    [t.technical.format, analysis.format ? analysis.format.toUpperCase() : "—"],
    [t.technical.size, analysis.sizeBytes !== null ? formatFileSize(analysis.sizeBytes) : "—"],
    [
      t.technical.received,
      <time key="received" dateTime={toUtcIso(analysis.createdAt) ?? undefined}>
        {formatDateTimeFr(analysis.createdAt)}
      </time>,
    ],
  ];
  if (extracted) {
    facts.push(
      [isSection ? t.technical.sections : t.technical.pages, String(analysis.segmentCount ?? "—")],
      [
        t.technical.quality,
        <Badge key="quality" tone={QUALITY_TONES[quality.overall]}>
          {t.quality[quality.overall]}
        </Badge>,
      ],
      [t.technical.extractionVersion, analysis.extractionVersion ?? "—"],
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{t.technical.title}</p>
          <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight">
            {analysis.title}
          </h1>
        </div>
        <StatusBadge status={analysis.status} />
      </div>

      {extracted ? <Alert tone="info">{t.technical.notice}</Alert> : null}
      {analysis.status === "pending_upload" ? (
        <Alert tone="warning">{t.pendingUpload}</Alert>
      ) : null}
      {analysis.status === "uploaded" || analysis.status === "extracting" ? (
        <Alert tone="info">{t.inProgress}</Alert>
      ) : null}
      {analysis.status === "failed" && analysis.error ? (
        <Alert tone="danger" title={t.failedTitle}>
          {analysis.error.message}
          {analysis.retryable ? null : ` ${t.fileRemoved}`}
        </Alert>
      ) : null}

      <Card>
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {extracted && isSection ? (
          <p className="mt-4 text-sm text-muted-foreground">{t.technical.sectionNote}</p>
        ) : null}
        {extracted && weakSegments > 0 ? (
          <Alert tone="warning" className="mt-4">
            {weakSegments} {t.technical.warningPartial}
          </Alert>
        ) : null}
      </Card>

      {extracted ? (
        <section aria-labelledby="apercu" className="flex flex-col gap-4">
          <h2 id="apercu" className="text-lg font-semibold tracking-tight">
            {t.technical.previewTitle}
          </h2>
          {preview.map((page) => {
            const truncated = page.extracted_text.length > PREVIEW_CHARS;
            return (
              <Card key={page.page_number} data-segment={page.page_number}>
                <div className="flex items-center justify-between gap-3">
                  <CardTitle className="text-base">
                    {locatorLabel} {page.page_number}
                  </CardTitle>
                  <Badge tone={QUALITY_TONES[page.extraction_quality]}>
                    {t.quality[page.extraction_quality]}
                  </Badge>
                </div>
                {page.extracted_text ? (
                  <p className="mt-3 whitespace-pre-wrap break-words font-mono text-xs leading-5 text-muted-foreground">
                    {page.extracted_text.slice(0, PREVIEW_CHARS)}
                    {truncated ? "…" : ""}
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">{t.technical.previewEmpty}</p>
                )}
                {truncated ? (
                  <p className="mt-2 text-xs text-muted-foreground">{t.technical.truncated}</p>
                ) : null}
              </Card>
            );
          })}
        </section>
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <AnalysisActions
          analysisId={analysis.id}
          status={analysis.status}
          retryable={analysis.retryable}
        />
        <Link
          href={routes.dashboard}
          className="no-print text-sm font-medium text-primary hover:underline"
        >
          {t.actions.backToDashboard}
        </Link>
      </div>
    </div>
  );
}
