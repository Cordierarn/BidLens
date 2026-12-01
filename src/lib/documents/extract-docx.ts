import mammoth from "mammoth";
import { EXTRACTION_LIMITS } from "@/lib/config/extraction";
import { DocumentRejection } from "./formats";
import { htmlToBlocks } from "./html-blocks";
import { segmentBlocks } from "./segment";

/**
 * Extraction du texte d'un DOCX et découpage en sections.
 *
 * À appeler uniquement après `inspectDocument`, qui a déjà vérifié la structure de l'archive
 * et borné sa taille décompressée. Ici : aucune macro exécutée (les documents à macros sont
 * refusés en amont), aucune image lue, aucun objet embarqué ouvert, aucun fichier externe
 * consulté, aucun lien suivi.
 */
export async function extractDocxSections(bytes: Uint8Array): Promise<string[]> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) },
      {
        // Les images ne sont jamais lues ni encodées : seul le texte nous intéresse.
        convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
        // Valeur par défaut de la bibliothèque, fixée explicitement : aucun accès à un
        // fichier référencé par le document.
        externalFileAccess: false,
        ignoreEmptyParagraphs: true,
      },
    );
    html = result.value;
  } catch (error) {
    throw new DocumentRejection("file_corrupted", { cause: error });
  }

  if (html.length > EXTRACTION_LIMITS.maxTotalChars * 2) {
    throw new DocumentRejection("document_too_long");
  }

  const sections = segmentBlocks(htmlToBlocks(html));
  if (sections.length > EXTRACTION_LIMITS.maxDocxSections) {
    throw new DocumentRejection("document_too_long");
  }
  return sections;
}
