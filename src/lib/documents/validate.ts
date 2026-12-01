import { EXTRACTION_LIMITS } from "@/lib/config/extraction";
import { DocumentRejection, MIME_BY_FORMAT, type DocumentFormat } from "./formats";
import { hasZipSignature, inflateZipEntry, readZipEntries, ZipError, type ZipEntry } from "./zip";

/**
 * Validation autoritative d'un document, à partir de ses octets réels.
 *
 * Ni l'extension, ni le type MIME annoncé par le navigateur, ni le type enregistré par Storage
 * ne sont utilisés comme preuve : seul le contenu fait foi.
 */

export type DocumentInspection = {
  format: DocumentFormat;
  mimeType: string;
  sizeBytes: number;
  /** Présence d'objets embarqués (ignorés, jamais lus ni exécutés). */
  hasEmbeddedObjects: boolean;
};

const PDF_HEADER = /%PDF-\d\.\d/;
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0];

const DOCX_MAIN_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
/** Documents et modèles avec macros, modèles : refusés. */
const DOCX_REFUSED_CONTENT_TYPES = [
  "application/vnd.ms-word.document.macroEnabled.main+xml",
  "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
];
const REQUIRED_DOCX_PARTS = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function latin1(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

/** La spécification PDF tolère des octets avant l'en-tête, dans les 1024 premiers octets. */
function looksLikePdf(bytes: Uint8Array): boolean {
  return PDF_HEADER.test(latin1(bytes.subarray(0, 1024)));
}

function rejectionFromZip(error: unknown): DocumentRejection {
  if (error instanceof ZipError) {
    switch (error.reason) {
      case "too_large":
      case "too_many_entries":
        return new DocumentRejection("document_too_long", { cause: error });
      case "not_zip":
        return new DocumentRejection("file_type_invalid", { cause: error });
      default:
        return new DocumentRejection("file_corrupted", { cause: error });
    }
  }
  return new DocumentRejection("file_corrupted", { cause: error });
}

function isXmlPart(entry: ZipEntry): boolean {
  return entry.name.endsWith(".xml") || entry.name.endsWith(".rels");
}

function inspectDocx(bytes: Uint8Array): { hasEmbeddedObjects: boolean } {
  const limits = EXTRACTION_LIMITS.docx;
  let entries: ZipEntry[];
  try {
    entries = readZipEntries(bytes, limits.maxEntries);
  } catch (error) {
    throw rejectionFromZip(error);
  }

  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  // Un ZIP quelconque n'est pas un DOCX : les parties caractéristiques doivent exister.
  if (REQUIRED_DOCX_PARTS.some((name) => !byName.has(name))) {
    throw new DocumentRejection("file_type_invalid");
  }
  if (entries.some((entry) => entry.encrypted)) throw new DocumentRejection("file_protected");
  if (entries.some((entry) => /(^|\/)vbaProject\.bin$/i.test(entry.name))) {
    throw new DocumentRejection("docx_macros_not_allowed");
  }
  if (entries.some((entry) => entry.name.includes("..") || entry.name.startsWith("/"))) {
    throw new DocumentRejection("file_corrupted");
  }

  const declaredTotal = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  if (declaredTotal > limits.maxDeclaredTotalBytes)
    throw new DocumentRejection("document_too_long");

  // Décompression réelle et bornée de toutes les parties XML : c'est ce que la bibliothèque
  // d'extraction lira. Les tailles déclarées ne sont pas crues sur parole.
  let totalXmlBytes = 0;
  let contentTypes = "";
  try {
    for (const entry of entries) {
      if (!isXmlPart(entry)) continue;
      const content = inflateZipEntry(bytes, entry, limits.maxXmlPartBytes);
      totalXmlBytes += content.length;
      if (totalXmlBytes > limits.maxTotalXmlBytes) throw new ZipError("too_large");
      if (entry.name === "[Content_Types].xml") contentTypes = new TextDecoder().decode(content);
    }
  } catch (error) {
    throw rejectionFromZip(error);
  }

  if (DOCX_REFUSED_CONTENT_TYPES.some((type) => contentTypes.includes(type))) {
    throw new DocumentRejection("docx_macros_not_allowed");
  }
  if (!contentTypes.includes(DOCX_MAIN_CONTENT_TYPE)) {
    throw new DocumentRejection("file_type_invalid");
  }

  return {
    hasEmbeddedObjects: entries.some((entry) => /^word\/(embeddings|activeX)\//i.test(entry.name)),
  };
}

/**
 * Identifie le format réel du document et vérifie sa structure.
 * Lève une DocumentRejection (code stable) si le fichier n'est pas acceptable.
 *
 * @param expectedFormat format annoncé à la création de l'analyse (extension) : le contenu
 *        réel doit lui correspondre.
 */
export function inspectDocument(
  bytes: Uint8Array,
  options: { maxBytes: number; expectedFormat?: DocumentFormat | null },
): DocumentInspection {
  if (bytes.length === 0) throw new DocumentRejection("file_empty");
  if (bytes.length > options.maxBytes) throw new DocumentRejection("file_too_large");

  let format: DocumentFormat;
  let hasEmbeddedObjects = false;

  if (hasZipSignature(bytes)) {
    ({ hasEmbeddedObjects } = inspectDocx(bytes));
    format = "docx";
  } else if (looksLikePdf(bytes)) {
    format = "pdf";
  } else if (startsWith(bytes, OLE_SIGNATURE)) {
    // Ancien format .doc ou document Office chiffré par mot de passe.
    throw new DocumentRejection("file_type_invalid");
  } else {
    throw new DocumentRejection("file_type_invalid");
  }

  if (options.expectedFormat && options.expectedFormat !== format) {
    throw new DocumentRejection("file_type_invalid");
  }

  return { format, mimeType: MIME_BY_FORMAT[format], sizeBytes: bytes.length, hasEmbeddedObjects };
}
