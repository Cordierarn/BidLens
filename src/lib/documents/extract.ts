import { EXTRACTION_LIMITS, EXTRACTION_VERSION, QUALITY_THRESHOLDS } from "@/lib/config/extraction";
import { extractDocxSections } from "./extract-docx";
import { extractPdfPages } from "./extract-pdf";
import { DocumentRejection, LOCATOR_BY_FORMAT, type DocumentFormat } from "./formats";
import { assessPdfText, computeTextStats, type DocumentTextStats } from "./quality";
import {
  measureText,
  normalizeExtractedText,
  segmentQuality,
  type ExtractionQuality,
} from "./text";

export type ExtractedSegment = {
  /** Numéro de page (PDF) ou de section (DOCX), à partir de 1, continu. */
  number: number;
  text: string;
  quality: ExtractionQuality;
};

export type ExtractionResult = {
  format: DocumentFormat;
  locatorType: "page" | "section";
  extractionVersion: string;
  segments: ExtractedSegment[];
  stats: DocumentTextStats;
};

/**
 * Extrait un document déjà validé par `inspectDocument`.
 *
 * Lève une DocumentRejection si le document n'est pas exploitable (PDF scanné, document
 * vide, protégé, illisible, trop long) et une ExtractionTimeout si la durée est dépassée.
 */
export async function extractDocument(
  bytes: Uint8Array,
  format: DocumentFormat,
  options: { now?: () => number } = {},
): Promise<ExtractionResult> {
  const now = options.now ?? Date.now;
  const deadline = now() + EXTRACTION_LIMITS.maxDurationMs;

  const rawSegments =
    format === "pdf"
      ? await extractPdfPages(bytes, { deadline })
      : await extractDocxSections(bytes);

  // Les pages d'un PDF sont toutes conservées, même vides : le numéro de page doit rester
  // celui du document. Les sections d'un DOCX sont par construction non vides.
  const texts = rawSegments.map(normalizeExtractedText);

  const totalLength = texts.reduce((sum, text) => sum + text.length, 0);
  if (totalLength > EXTRACTION_LIMITS.maxTotalChars)
    throw new DocumentRejection("document_too_long");

  let stats: DocumentTextStats;
  if (format === "pdf") {
    const assessment = assessPdfText(texts);
    if (assessment.probablyScanned) throw new DocumentRejection("pdf_no_text");
    stats = assessment.stats;
  } else {
    stats = computeTextStats(texts);
    if (stats.totalChars < QUALITY_THRESHOLDS.docx.minTotalChars) {
      throw new DocumentRejection("document_empty");
    }
  }

  return {
    format,
    locatorType: LOCATOR_BY_FORMAT[format],
    extractionVersion: EXTRACTION_VERSION,
    segments: texts.map((text, index) => ({
      number: index + 1,
      text,
      quality: segmentQuality(measureText(text), LOCATOR_BY_FORMAT[format]),
    })),
    stats,
  };
}
