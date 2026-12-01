export const DOCUMENT_FORMATS = ["pdf", "docx"] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const MIME_BY_FORMAT = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const satisfies Record<DocumentFormat, string>;

export const LOCATOR_BY_FORMAT = {
  pdf: "page",
  docx: "section",
} as const satisfies Record<DocumentFormat, "page" | "section">;

export function formatFromMime(mime: string | null | undefined): DocumentFormat | null {
  if (mime === MIME_BY_FORMAT.pdf) return "pdf";
  if (mime === MIME_BY_FORMAT.docx) return "docx";
  return null;
}

/**
 * Codes de rejet d'un document. Tous sont définitifs : le même fichier produira le même
 * résultat, il est donc supprimé et l'analyse n'est pas relançable.
 */
export type DocumentRejectionCode =
  | "file_empty"
  | "file_too_large"
  | "file_type_invalid"
  | "file_corrupted"
  | "file_protected"
  | "docx_macros_not_allowed"
  | "pdf_no_text"
  | "document_empty"
  | "document_too_long";

export class DocumentRejection extends Error {
  readonly code: DocumentRejectionCode;

  constructor(code: DocumentRejectionCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "DocumentRejection";
    this.code = code;
  }
}

/** Dépassement de la durée d'extraction : incident de traitement, potentiellement relançable. */
export class ExtractionTimeout extends Error {
  constructor() {
    super("extraction_timeout");
    this.name = "ExtractionTimeout";
  }
}
