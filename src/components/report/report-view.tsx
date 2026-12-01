import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { AnalysisResult } from "@/lib/ai/result";
import { dimensionLabel } from "@/lib/ai/scoring";
import type { Blocker, Fact } from "@/lib/ai/types";
import { formatDateFr } from "@/lib/format/date";
import { fr } from "@/lib/i18n/fr";
import {
  buildReportModel,
  REPORT_SECTIONS,
  type FactGroups,
  type ReportModel,
  type ReportSection,
} from "@/lib/report/model";
import { cn } from "@/lib/utils";
import { EvidenceBadge, FactSources, locatorLabel, NotFound, type LocatorType } from "./sources";

const t = fr.report;
type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const VERDICT_STYLE = {
  GO: "border-success bg-success-soft text-success",
  CLARIFY: "border-warning bg-warning-soft text-warning",
  NO_GO: "border-danger bg-danger-soft text-danger",
} as const;

const label = <K extends string>(map: Record<K, string>, key: string | null | undefined) =>
  key && key in map ? map[key as K] : null;

function Section({
  id,
  count,
  notice,
  children,
}: {
  id: ReportSection | "summary";
  count?: number;
  notice?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <Card className="flex flex-col gap-4">
        <div>
          <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight">
            {t.sections[id]}
            {count !== undefined && count > 0 ? (
              <span className="ml-2 text-sm font-normal text-muted-foreground">({count})</span>
            ) : null}
          </h2>
          {notice ? <p className="mt-1 text-sm text-muted-foreground">{notice}</p> : null}
        </div>
        {children}
      </Card>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

function FactItem({
  fact,
  locatorType,
  badges,
  children,
}: {
  fact: Fact;
  locatorType: LocatorType;
  badges?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li
      data-fact={fact.id}
      className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-semibold">
          <span className="mr-2 font-mono text-xs font-normal text-muted-foreground">
            {fact.id}
          </span>
          {fact.title}
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {badges}
          <EvidenceBadge fact={fact} />
        </div>
      </div>
      {fact.description && fact.description !== fact.title ? (
        <p className="break-words text-sm leading-6 text-muted-foreground">{fact.description}</p>
      ) : null}
      {children}
      <FactSources fact={fact} locatorType={locatorType} />
      <p className="text-xs text-muted-foreground">{fr.confidence[fact.confidence]}</p>
    </li>
  );
}

/** Liste de faits : les vérifiés d'abord, puis les déductions, puis les non vérifiés à part. */
function FactList({
  groups,
  locatorType,
  render,
  inferredTitle,
}: {
  groups: FactGroups;
  locatorType: LocatorType;
  render: (fact: Fact) => { badges?: ReactNode; extra?: ReactNode };
  inferredTitle?: string;
}) {
  const list = (facts: Fact[]) => (
    <ul className="flex flex-col gap-4">
      {facts.map((fact) => {
        const { badges, extra } = render(fact);
        return (
          <FactItem key={fact.id} fact={fact} locatorType={locatorType} badges={badges}>
            {extra}
          </FactItem>
        );
      })}
    </ul>
  );
  return (
    <>
      {groups.verified.length > 0 ? list(groups.verified) : null}
      {groups.inferred.length > 0 ? (
        <div data-group="inferred" className="rounded-control border border-dotted border-info p-4">
          <p className="mb-3 text-sm font-semibold text-info">
            {inferredTitle ?? t.source.inference}
          </p>
          {list(groups.inferred)}
        </div>
      ) : null}
      {groups.unverified.length > 0 ? (
        <div
          data-group="unverified"
          className="rounded-control border border-dashed border-warning p-4"
        >
          <p className="text-sm font-semibold text-warning">{t.unverifiedGroup}</p>
          <p className="mb-3 text-xs text-muted-foreground">{t.unverifiedGroupHelp}</p>
          {list(groups.unverified)}
        </div>
      ) : null}
    </>
  );
}

/** Renvoi vers un fait cité à l'appui d'une évaluation, avec son premier repère. */
function FactRefs({
  ids,
  model,
  locatorType,
}: {
  ids: readonly string[];
  model: ReportModel;
  locatorType: LocatorType;
}) {
  const facts = ids.map((id) => model.factsById.get(id)).filter((fact) => fact !== undefined);
  if (facts.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {facts.map((fact) => {
        const source = fact.sources[0];
        return (
          <li key={fact.id} className="border-l-4 border-solid border-success pl-3 text-sm">
            <span className="font-mono text-xs text-muted-foreground">{fact.id}</span>{" "}
            <span className="font-medium">{fact.title}</span>
            {source ? (
              <span className="text-muted-foreground">
                {" — "}
                {locatorLabel(locatorType, source.matched_locator ?? source.locator)} : «{" "}
                {source.quote} »
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function BlockerItem({ blocker, locatorType }: { blocker: Blocker; locatorType: LocatorType }) {
  const confirmed = blocker.status === "confirmed";
  return (
    <li
      data-blocker={blocker.status}
      className={cn(
        "rounded-control border-l-4 p-4",
        confirmed ? "border-danger bg-danger-soft" : "border-dashed border-warning bg-warning-soft",
      )}
    >
      <p
        className={cn(
          "text-xs font-semibold uppercase",
          confirmed ? "text-danger" : "text-warning",
        )}
      >
        {confirmed ? t.blockerConfirmed : t.blockerPotential}
      </p>
      <p className="mt-1 break-words text-sm font-semibold">{blocker.condition}</p>
      <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{t.blockerCriterion}</dt>
          <dd className="break-words">{blocker.criterion_value}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {t.blockerEvidence} ({blocker.fact_id}) — {t.source[blocker.verification_status]}
          </dt>
          <dd className="break-words">« {blocker.evidence} »</dd>
        </div>
      </dl>
      <p className="sr-only">{locatorType}</p>
    </li>
  );
}

function scoreTone(score: number | null): Tone {
  if (score === null) return "neutral";
  return score >= 70 ? "success" : score >= 40 ? "warning" : "danger";
}

export function ReportView({ result }: { result: AnalysisResult }) {
  const model = buildReportModel(result);
  const locatorType = result.locator_type;
  const { verdict } = result;
  const citations = result.stats.citations;

  return (
    <div className="flex flex-col gap-6" data-report={result.schema_version}>
      {result.simulated ? (
        <Alert tone="danger" role="status">
          {t.simulated}
        </Alert>
      ) : null}

      <Card className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <div
            data-verdict={verdict.value}
            className={cn(
              "rounded-card border-2 px-5 py-3 text-2xl font-bold tracking-tight",
              VERDICT_STYLE[verdict.value],
            )}
          >
            {fr.verdict[verdict.value]}
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-3">
            <div>
              <dt className="text-xs text-muted-foreground">{t.score}</dt>
              <dd className="text-2xl font-semibold" data-score={verdict.score ?? ""}>
                {verdict.score === null ? (
                  <span className="text-base font-medium">{t.scoreUnavailable}</span>
                ) : (
                  <>
                    {verdict.score}
                    <span className="text-base font-normal text-muted-foreground"> / 100</span>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground" title={t.coverageHelp}>
                {t.coverage}
              </dt>
              <dd className="text-2xl font-semibold" data-coverage={verdict.coverage}>
                {verdict.coverage}
                <span className="text-base font-normal text-muted-foreground"> %</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t.confidence}</dt>
              <dd className="pt-1.5 text-base font-semibold">
                {fr.confidence[verdict.confidence]}
              </dd>
            </div>
          </dl>
        </div>
        {verdict.provisional ? <Alert tone="warning">{t.provisional}</Alert> : null}
        <p className="break-words text-base leading-7">{result.headline}</p>
        <div>
          <h2 className="text-sm font-semibold">{t.whyVerdict}</h2>
          <ul className="mt-2 list-disc pl-5 text-sm leading-6" data-verdict-reasons>
            {verdict.reasons.map((reason, index) => (
              <li key={index} className="break-words" data-reason={reason.code}>
                {reason.code in t.reasonPrefix
                  ? `${t.reasonPrefix[reason.code as keyof typeof t.reasonPrefix]} : `
                  : ""}
                {reason.detail}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{t.explanationLabel}</p>
          <p className="break-words text-sm leading-6 text-muted-foreground">
            {verdict.explanation}
          </p>
        </div>
      </Card>

      <nav aria-label={fr.nav.main} className="no-print flex flex-wrap gap-2 text-sm">
        {REPORT_SECTIONS.map((section) => (
          <a
            key={section}
            href={`#${section}`}
            className="rounded-full border border-border bg-surface px-3 py-1 font-medium text-muted-foreground hover:text-foreground"
          >
            {t.sections[section]}
            {model.counts[section] > 0 && section !== "scoring"
              ? ` (${model.counts[section]})`
              : ""}
          </a>
        ))}
      </nav>

      <Section id="blockers" count={model.counts.blockers}>
        {model.counts.blockers === 0 ? (
          <Empty>{t.empty.blockers}</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {[...model.blockers.confirmed, ...model.blockers.potential].map((blocker, index) => (
              <BlockerItem key={index} blocker={blocker} locatorType={locatorType} />
            ))}
          </ul>
        )}
      </Section>

      <Section id="strengths" count={model.counts.strengths}>
        {model.strengths.length === 0 ? (
          <Empty>{t.empty.strengths}</Empty>
        ) : (
          <ul className="flex flex-col gap-4">
            {model.strengths.map((strength, index) => (
              <li
                key={index}
                className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
              >
                <h3 className="break-words text-sm font-semibold">{strength.title}</h3>
                <p className="break-words text-sm leading-6 text-muted-foreground">
                  {strength.explanation}
                </p>
                <FactRefs ids={strength.fact_ids} model={model} locatorType={locatorType} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="clarify" count={model.counts.clarify}>
        {model.counts.clarify === 0 ? (
          <Empty>{t.empty.clarify}</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {[...model.clarifications.critical, ...model.clarifications.other].map(
              (item, index) => (
                <li
                  key={index}
                  data-missing={item.critical ? "critical" : "normal"}
                  className="flex flex-col gap-1 border-l-4 border-border-strong pl-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-semibold">{item.topic}</h3>
                    {item.critical ? <Badge tone="danger">{t.priority.CRITICAL}</Badge> : null}
                  </div>
                  {item.origin === "summary_field" ? (
                    <NotFound />
                  ) : (
                    <p className="break-words text-sm text-muted-foreground">
                      {item.why_it_matters}
                    </p>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </Section>

      <Section id="dates" count={model.counts.dates}>
        {model.counts.dates === 0 ? <Empty>{t.empty.dates}</Empty> : null}
        <FactList
          groups={model.dates}
          locatorType={locatorType}
          render={(fact) => ({
            badges: (
              <Badge tone="info">
                {label(t.dateKind, fact.attributes.kind) ?? t.dateKind.other}
              </Badge>
            ),
            extra: (
              <p className="text-sm font-medium">
                {fact.attributes.normalized_value
                  ? formatDateFr(fact.attributes.normalized_value)
                  : fact.attributes.original_value}
                {fact.attributes.normalized_value && fact.attributes.original_value ? (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    (« {fact.attributes.original_value} »)
                  </span>
                ) : null}
              </p>
            ),
          })}
        />
      </Section>

      <Section id="requirements" count={model.counts.requirements}>
        {model.counts.requirements === 0 ? <Empty>{t.empty.requirements}</Empty> : null}
        <FactList
          groups={model.requirements}
          locatorType={locatorType}
          render={(fact) => {
            const obligation = fact.attributes.obligation;
            return {
              badges: (
                <>
                  <Badge>{label(t.category, fact.attributes.category) ?? t.category.other}</Badge>
                  <Badge
                    tone={
                      obligation === "mandatory"
                        ? "danger"
                        : obligation === "ambiguous"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {label(t.obligation, obligation) ?? t.obligation.undetermined}
                  </Badge>
                </>
              ),
            };
          }}
        />
      </Section>

      <Section id="deliverables" count={model.counts.deliverables}>
        {model.counts.deliverables === 0 ? <Empty>{t.empty.deliverables}</Empty> : null}
        <FactList
          groups={model.deliverables}
          locatorType={locatorType}
          render={(fact) => {
            const details = [
              fact.attributes.format,
              fact.attributes.due,
              fact.attributes.owner,
              fact.attributes.frequency,
            ].filter(Boolean);
            return {
              extra:
                details.length > 0 ? (
                  <p className="break-words text-sm">{details.join(" · ")}</p>
                ) : null,
            };
          }}
        />
      </Section>

      <Section id="documents" count={model.counts.documents}>
        {model.counts.documents === 0 ? <Empty>{t.empty.documents}</Empty> : null}
        {model.documents.verified.length > 0 ? (
          <p className="text-sm font-semibold">{t.documentsExplicit}</p>
        ) : null}
        <FactList
          groups={model.documents}
          locatorType={locatorType}
          inferredTitle={t.documentsInferred}
          render={(fact) => ({
            extra: fact.attributes.rationale ? (
              <p className="break-words text-sm text-muted-foreground">
                {fact.attributes.rationale}
              </p>
            ) : null,
          })}
        />
      </Section>

      <Section id="risks" count={model.counts.risks} notice={t.risksNotice}>
        {model.counts.risks === 0 ? <Empty>{t.empty.risks}</Empty> : null}
        <FactList
          groups={model.risks}
          locatorType={locatorType}
          render={(fact) => {
            const severity = fact.attributes.severity;
            return {
              badges: (
                <>
                  <Badge>
                    {label(t.riskCategory, fact.attributes.category) ?? t.riskCategory.other}
                  </Badge>
                  <Badge
                    tone={
                      severity === "high" ? "danger" : severity === "medium" ? "warning" : "neutral"
                    }
                  >
                    {label(t.severity, severity) ?? "—"}
                  </Badge>
                </>
              ),
              extra: fact.attributes.human_check ? (
                <p className="break-words text-sm">
                  <span className="font-medium">{t.humanCheck} : </span>
                  {fact.attributes.human_check}
                </p>
              ) : null,
            };
          }}
        />
      </Section>

      <Section
        id="contradictions"
        count={model.counts.contradictions}
        notice={t.contradictionNotice}
      >
        {model.contradictions.length === 0 ? (
          <Empty>{t.empty.contradictions}</Empty>
        ) : (
          <ul className="flex flex-col gap-4">
            {model.contradictions.map((item) => (
              <li
                key={item.id}
                data-contradiction={item.id}
                className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-sm font-semibold">{item.nature}</h3>
                  {item.critical ? <Badge tone="danger">{t.priority.CRITICAL}</Badge> : null}
                </div>
                <p className="break-words text-sm leading-6 text-muted-foreground">
                  {item.explanation}
                </p>
                <FactRefs ids={item.fact_ids} model={model} locatorType={locatorType} />
                <p className="break-words text-sm">
                  <span className="font-medium">{t.sections.questions} : </span>
                  {item.question}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="questions" count={model.counts.questions}>
        {model.questions.length === 0 ? (
          <Empty>{t.empty.questions}</Empty>
        ) : (
          <ol className="flex flex-col gap-4">
            {model.questions.map((item, index) => (
              <li
                key={index}
                className="flex flex-col gap-1.5 border-t border-border pt-4 first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-semibold">{item.question}</p>
                  <Badge
                    tone={
                      item.priority === "CRITICAL"
                        ? "danger"
                        : item.priority === "HIGH"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {t.priority[item.priority]}
                  </Badge>
                </div>
                <p className="break-words text-sm text-muted-foreground">
                  <span className="font-medium">{t.questionWhy} : </span>
                  {item.rationale}
                </p>
                <FactRefs ids={item.fact_ids} model={model} locatorType={locatorType} />
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section id="plan" count={model.counts.plan} notice={t.planNotice}>
        {result.response_plan.length === 0 ? (
          <Empty>{t.empty.plan}</Empty>
        ) : (
          <ol className="flex flex-col gap-4">
            {result.response_plan.map((section, index) => (
              <li
                key={index}
                className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
              >
                <h3 className="break-words text-sm font-semibold">
                  {index + 1}. {section.title}
                </h3>
                <p className="break-words text-sm text-muted-foreground">
                  <span className="font-medium">{t.planObjective} : </span>
                  {section.objective}
                </p>
                <ul className="list-disc pl-5 text-sm leading-6">
                  {section.key_points.map((point, pointIndex) => (
                    <li key={pointIndex} className="break-words">
                      {point}
                    </li>
                  ))}
                </ul>
                {section.requirement_ids.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t.planRequirements} :{" "}
                    <span className="font-mono">{section.requirement_ids.join(", ")}</span>
                  </p>
                ) : null}
                {section.internal_inputs_needed.length > 0 ? (
                  <p className="break-words text-xs text-muted-foreground">
                    {t.planInternal} : {section.internal_inputs_needed.join(" ; ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section id="scoring" notice={t.scoringNotice}>
        <ul className="flex flex-col gap-4">
          {result.evaluation.dimensions.map((dimension) => (
            <li
              key={dimension.dimension}
              data-dimension={dimension.dimension}
              className="flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {dimensionLabel(dimension.dimension)}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {t.weight} {dimension.weight} %
                  </span>
                </h3>
                {dimension.assessable && dimension.score !== null ? (
                  <Badge tone={scoreTone(dimension.score)}>{dimension.score} / 100</Badge>
                ) : (
                  <Badge data-evidence="missing">{t.notAssessable}</Badge>
                )}
              </div>
              <p className="break-words text-sm leading-6 text-muted-foreground">
                {dimension.assessable
                  ? dimension.justification
                  : (dimension.not_assessable_reason ?? dimension.justification)}
              </p>
              <FactRefs ids={dimension.fact_ids} model={model} locatorType={locatorType} />
              {dimension.missing_information.length > 0 ? (
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {dimension.missing_information.map((item, index) => (
                    <li key={index} className="break-words">
                      {item}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {dimension.method === "computed" ? t.computed : t.proposed} ·{" "}
                {fr.confidence[dimension.confidence]}
              </p>
            </li>
          ))}
        </ul>
        <p className="border-t border-border pt-4 text-sm" data-citation-stats>
          {t.citationsSummary
            .replace("{verified}", String(citations.produced - citations.rejected))
            .replace("{produced}", String(citations.produced))
            .replace("{rejected}", String(citations.rejected))}
        </p>
      </Section>

      <Section id="summary">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {result.summary.map((entry) => {
            const fact = entry.fact_id ? model.factsById.get(entry.fact_id) : undefined;
            const source = fact?.sources[0];
            return (
              <div key={entry.field} className="min-w-0" data-summary={entry.status}>
                <dt className="text-xs text-muted-foreground">{entry.label}</dt>
                <dd className="mt-1 break-words text-sm">
                  {entry.status === "found" && entry.value ? (
                    <>
                      <span className="font-medium">{entry.value}</span>
                      {source ? (
                        <span className="block border-l-4 border-solid border-success pl-2 text-xs text-muted-foreground">
                          {locatorLabel(locatorType, source.matched_locator ?? source.locator)} : «{" "}
                          {source.quote} »
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <NotFound />
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </Section>
    </div>
  );
}
