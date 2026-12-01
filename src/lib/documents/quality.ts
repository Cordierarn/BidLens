import { QUALITY_THRESHOLDS } from "@/lib/config/extraction";
import { measureText, type ExtractionQuality } from "./text";

export type DocumentTextStats = {
  segmentCount: number;
  totalChars: number;
  averageCharsPerSegment: number;
  /** Part des segments presque vides (0 à 1). */
  nearlyEmptyRatio: number;
  /** Part de caractères exploitables sur l'ensemble du document (0 à 1). */
  usableRatio: number;
};

export type ScanReason =
  | "total_chars_below_minimum"
  | "average_chars_per_page_below_minimum"
  | "too_many_nearly_empty_pages"
  | "usable_ratio_below_minimum";

export type ScanAssessment = {
  /** Vrai si le PDF est probablement scanné ou ne contient pas assez de texte exploitable. */
  probablyScanned: boolean;
  /** Critères déclenchés, pour rendre la décision explicable. */
  reasons: ScanReason[];
  stats: DocumentTextStats;
};

export function computeTextStats(texts: readonly string[]): DocumentTextStats {
  let totalChars = 0;
  let weightedUsable = 0;
  let nearlyEmpty = 0;
  for (const text of texts) {
    const measure = measureText(text);
    totalChars += measure.chars;
    weightedUsable += measure.usableRatio * measure.chars;
    if (measure.chars < QUALITY_THRESHOLDS.page.nearlyEmptyChars) nearlyEmpty++;
  }
  const segmentCount = texts.length;
  return {
    segmentCount,
    totalChars,
    averageCharsPerSegment: segmentCount === 0 ? 0 : totalChars / segmentCount,
    nearlyEmptyRatio: segmentCount === 0 ? 1 : nearlyEmpty / segmentCount,
    usableRatio: totalChars === 0 ? 0 : weightedUsable / totalChars,
  };
}

/**
 * Détecte un PDF probablement scanné ou inexploitable.
 *
 * La décision ne repose pas sur la seule absence de texte : un PDF est écarté dès qu'UN des
 * critères suivants est vrai (seuils dans QUALITY_THRESHOLDS.pdf) :
 *   1. trop peu de texte au total ;
 *   2. trop peu de texte en moyenne par page ;
 *   3. trop de pages presque vides ;
 *   4. trop peu de caractères exploitables (texte mal décodé, polices sans table Unicode).
 */
export function assessPdfText(pageTexts: readonly string[]): ScanAssessment {
  const thresholds = QUALITY_THRESHOLDS.pdf;
  const stats = computeTextStats(pageTexts);
  const reasons: ScanReason[] = [];

  if (stats.totalChars < thresholds.minTotalChars) reasons.push("total_chars_below_minimum");
  if (stats.averageCharsPerSegment < thresholds.minAverageCharsPerPage) {
    reasons.push("average_chars_per_page_below_minimum");
  }
  if (stats.nearlyEmptyRatio > thresholds.maxNearlyEmptyPageRatio) {
    reasons.push("too_many_nearly_empty_pages");
  }
  if (stats.totalChars > 0 && stats.usableRatio < thresholds.minUsableRatio) {
    reasons.push("usable_ratio_below_minimum");
  }
  return { probablyScanned: reasons.length > 0, reasons, stats };
}

export type QualitySummary = {
  overall: ExtractionQuality;
  counts: Record<ExtractionQuality, number>;
};

/**
 * Qualité d'ensemble affichée à l'utilisateur, déduite des qualités par segment :
 * « bonne » si au moins 90 % des segments sont bons, « médiocre » si la majorité est médiocre
 * ou vide, « partielle » sinon.
 */
export function summarizeQuality(qualities: readonly ExtractionQuality[]): QualitySummary {
  const counts: Record<ExtractionQuality, number> = { good: 0, partial: 0, poor: 0, empty: 0 };
  for (const quality of qualities) counts[quality]++;
  const total = qualities.length;
  let overall: ExtractionQuality;
  if (total === 0) overall = "empty";
  else if (counts.good / total >= 0.9) overall = "good";
  else if ((counts.poor + counts.empty) / total > 0.5) overall = "poor";
  else overall = "partial";
  return { overall, counts };
}
