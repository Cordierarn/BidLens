import { CircleCheck, CircleHelp, Lightbulb, TriangleAlert } from "lucide-react";
import type { Fact, FactSource, VerificationStatus } from "@/lib/ai/types";
import { fr } from "@/lib/i18n/fr";
import { evidenceKind, type EvidenceKind } from "@/lib/report/model";
import { cn } from "@/lib/utils";

const t = fr.report;

export type LocatorType = "page" | "section";

export function locatorLabel(type: LocatorType, number: number): string {
  return `${type === "section" ? t.source.section : t.source.page} ${number}`;
}

/**
 * Quatre apparences volontairement distinctes : vérifié (trait plein, vert), déduction
 * (pointillés, bleu), non vérifié (tirets, orange), absent (gris). La forme du trait et
 * l'icône changent avec la couleur : l'état reste lisible sans la couleur et à l'impression.
 */
const STATUS_STYLE: Record<VerificationStatus, { box: string; text: string }> = {
  VERIFIED_EXACT: { box: "border-success border-solid", text: "text-success" },
  VERIFIED_NORMALIZED: { box: "border-success border-solid", text: "text-success" },
  VERIFIED_NEIGHBOR: { box: "border-success border-solid", text: "text-success" },
  UNVERIFIED: { box: "border-warning border-dashed", text: "text-warning" },
};

function SourceItem({ source, locatorType }: { source: FactSource; locatorType: LocatorType }) {
  const verified = source.status !== "UNVERIFIED";
  const style = STATUS_STYLE[source.status];
  const Icon = verified ? CircleCheck : TriangleAlert;
  const moved = source.matched_locator !== null && source.matched_locator !== source.locator;
  return (
    <figure data-source-status={source.status} className={cn("border-l-4 pl-3", style.box)}>
      <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-semibold text-foreground">
          {locatorLabel(locatorType, source.locator)}
        </span>
        <span className={cn("inline-flex items-center gap-1 font-medium", style.text)}>
          <Icon aria-hidden="true" className="size-3.5" />
          {t.source[source.status]}
        </span>
        {moved && source.matched_locator !== null ? (
          <span className="text-muted-foreground">
            ({t.source.foundAt} {locatorLabel(locatorType, source.matched_locator).toLowerCase()})
          </span>
        ) : null}
      </figcaption>
      <blockquote
        className={cn(
          "mt-1 break-words text-sm leading-6",
          verified ? "text-foreground" : "text-muted-foreground",
        )}
      >
        « {source.quote} »
      </blockquote>
      {verified ? null : <p className="mt-1 text-xs text-warning">{t.source.unverifiedHelp}</p>}
    </figure>
  );
}

/** Sources d'un fait : toutes les mentions sont conservées et affichées. */
export function FactSources({ fact, locatorType }: { fact: Fact; locatorType: LocatorType }) {
  if (fact.sources.length === 0) {
    return (
      <p
        data-source-status="INFERENCE"
        className="flex items-start gap-1.5 border-l-4 border-dotted border-info pl-3 text-xs text-info"
      >
        <Lightbulb aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        {t.source.inferenceHelp}
      </p>
    );
  }
  const [first, ...others] = fact.sources;
  return (
    <div className="flex flex-col gap-2">
      {first ? <SourceItem source={first} locatorType={locatorType} /> : null}
      {others.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-primary">
            {t.source.otherSources} ({others.length})
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {others.map((source, index) => (
              <SourceItem key={index} source={source} locatorType={locatorType} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

const EVIDENCE_BADGE: Record<EvidenceKind, { className: string; icon: typeof CircleCheck }> = {
  verified: { className: "bg-success-soft text-success", icon: CircleCheck },
  inference: { className: "bg-info-soft text-info", icon: Lightbulb },
  unverified: { className: "bg-warning-soft text-warning", icon: TriangleAlert },
};

/** Pastille d'état de preuve d'un fait, affichée à côté de son titre. */
export function EvidenceBadge({ fact }: { fact: Fact }) {
  const kind = evidenceKind(fact);
  const { className, icon: Icon } = EVIDENCE_BADGE[kind];
  const label = kind === "inference" ? t.source.inference : t.source[fact.verification_status];
  return (
    <span
      data-evidence={kind}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

/** Information absente du document : jamais remplacée par une valeur supposée. */
export function NotFound() {
  return (
    <span
      data-evidence="missing"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground"
    >
      <CircleHelp aria-hidden="true" className="size-3.5" />
      {t.notFound}
    </span>
  );
}
