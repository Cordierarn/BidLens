import { SEGMENTATION } from "@/lib/config/extraction";
import type { Block } from "./html-blocks";

/**
 * Découpage déterministe d'un document sans pagination (DOCX) en sections numérotées.
 *
 * Règles, appliquées dans l'ordre du document :
 *   1. Un titre de niveau <= maxHeadingLevel ouvre une nouvelle section, sauf si la section
 *      courante ne contient encore que des titres (les titres successifs restent groupés
 *      avec le contenu qui les suit).
 *   2. Si ajouter un bloc ferait dépasser targetChars, la section courante est close et le
 *      bloc ouvre la suivante.
 *   3. Un bloc isolé plus long que hardMaxChars est découpé, de préférence à un saut de
 *      ligne, sinon à une espace.
 *
 * Le résultat ne dépend que du contenu et de ces paramètres : un même document produit
 * toujours les mêmes sections pour une même EXTRACTION_VERSION.
 */

type SegmentationConfig = {
  maxHeadingLevel: number;
  targetChars: number;
  hardMaxChars: number;
};

function splitOversized(text: string, hardMax: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > hardMax) {
    const window = rest.slice(0, hardMax);
    let cut = window.lastIndexOf("\n");
    if (cut < hardMax / 2) cut = window.lastIndexOf(" ");
    if (cut < hardMax / 2) cut = hardMax;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function separatorBetween(previous: Block, next: Block): string {
  return previous.kind === "list_item" && next.kind === "list_item" ? "\n" : "\n\n";
}

export function segmentBlocks(
  blocks: readonly Block[],
  config: SegmentationConfig = SEGMENTATION,
): string[] {
  const sections: string[] = [];
  let current = "";
  let previous: Block | null = null;
  let hasBody = false;

  const close = () => {
    if (current.trim()) sections.push(current.trim());
    current = "";
    previous = null;
    hasBody = false;
  };

  for (const block of blocks) {
    const pieces: string[] =
      block.text.length > config.hardMaxChars
        ? splitOversized(block.text, config.hardMaxChars)
        : [block.text];

    for (const piece of pieces) {
      const startsSection =
        block.kind === "heading" && block.level <= config.maxHeadingLevel && hasBody;
      const separator: string = previous ? separatorBetween(previous, block) : "";
      const wouldOverflow =
        current.length > 0 && current.length + separator.length + piece.length > config.targetChars;

      if (startsSection || (wouldOverflow && hasBody)) close();

      current += (previous ? separatorBetween(previous, block) : "") + piece;
      previous = block;
      if (block.kind !== "heading") hasBody = true;
    }
  }
  close();
  return sections;
}
