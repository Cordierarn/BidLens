import { getDocumentProxy } from "unpdf";
import { EXTRACTION_LIMITS } from "@/lib/config/extraction";
import { DocumentRejection, ExtractionTimeout } from "./formats";

/**
 * Extraction du texte d'un PDF, page par page.
 *
 * Le PDF est traité uniquement comme une source de texte : aucun rendu, aucune image décodée,
 * aucun lien suivi, aucun script exécuté, aucun formulaire XFA interprété, aucune ressource
 * externe chargée.
 */

type TextItem = { str?: string; hasEOL?: boolean };

/** Erreurs de pdf.js qui signifient que le fichier lui-même est illisible (déterministe). */
const CORRUPTED_ERRORS = new Set([
  "InvalidPDFException",
  "FormatError",
  "MissingPDFException",
  "UnexpectedResponseException",
  "XRefParseException",
  "XRefEntryException",
]);

function rejectionFromPdfError(error: unknown): DocumentRejection {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "PasswordException")
    return new DocumentRejection("file_protected", { cause: error });
  if (CORRUPTED_ERRORS.has(name)) return new DocumentRejection("file_corrupted", { cause: error });
  // Toute autre erreur d'analyse d'un même fichier se reproduirait à l'identique.
  return new DocumentRejection("file_corrupted", { cause: error });
}

export async function extractPdfPages(
  bytes: Uint8Array,
  options: { deadline: number } = { deadline: Date.now() + EXTRACTION_LIMITS.maxDurationMs },
): Promise<string[]> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // Copie : pdf.js prend possession du tampon qu'on lui confie.
    pdf = await getDocumentProxy(new Uint8Array(bytes), {
      verbosity: 0,
      stopAtErrors: false,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      isOffscreenCanvasSupported: false,
    });
  } catch (error) {
    throw rejectionFromPdfError(error);
  }

  try {
    if (pdf.numPages < 1) throw new DocumentRejection("file_corrupted");
    if (pdf.numPages > EXTRACTION_LIMITS.maxPdfPages)
      throw new DocumentRejection("document_too_long");

    const pages: string[] = [];
    let totalChars = 0;

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if (Date.now() > options.deadline) throw new ExtractionTimeout();

      let text: string;
      try {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        text = (content.items as TextItem[])
          .filter((item) => typeof item.str === "string")
          .map((item) => `${item.str}${item.hasEOL ? "\n" : ""}`)
          .join("");
        page.cleanup();
      } catch (error) {
        throw rejectionFromPdfError(error);
      }

      totalChars += text.length;
      if (totalChars > EXTRACTION_LIMITS.maxTotalChars)
        throw new DocumentRejection("document_too_long");
      pages.push(text);
    }
    return pages;
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}
