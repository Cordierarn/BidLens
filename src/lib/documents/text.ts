import { QUALITY_THRESHOLDS } from "@/lib/config/extraction";

export type ExtractionQuality = "good" | "partial" | "poor" | "empty";

export type TextMeasure = {
  /** Nombre de caractères non blancs. */
  chars: number;
  /** Part de lettres, chiffres, ponctuation et symboles usuels parmi les caractères non blancs. */
  usableRatio: number;
};

/**
 * Nettoyage volontairement léger du texte extrait.
 *
 * Objectif : rendre le texte stockable et lisible sans s'éloigner de ce que contient le
 * document, afin que la recherche ultérieure d'un extrait cité reste possible.
 * Aucune correction, aucune reformulation, aucune suppression de mots ou de césures.
 */
export function normalizeExtractedText(text: string): string {
  return (
    text
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      // Séparateurs de ligne Unicode, saut de page et tabulation verticale -> saut de ligne.
      .replace(/[\u{2028}\u{2029}\x0c\x0b]/gu, "\n")
      // Caractères de contrôle (dont NUL, refusé par PostgreSQL), sauf tabulation et saut de ligne.
      .replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g, "")
      // Tabulations et espaces spéciaux (insécables, fines, cadratins) -> espace simple.
      .replace(/[\t\xa0\u{2000}-\u{200A}\u{202F}\u{205F}\u{3000}]/gu, " ")
      .replace(/ {2,}/g, " ")
      // Espaces en début et fin de ligne.
      .replace(/ ?\n ?/g, "\n")
      // Au plus une ligne vide consécutive.
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/** U+FFFD : produit par un texte qui n'a pas pu être décodé. */
const REPLACEMENT_CHARACTER = String.fromCodePoint(0xfffd);

const USABLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{Sc}\p{Sm}°%€$£§@&#+=<>|~^`]/u;

export function measureText(text: string): TextMeasure {
  let chars = 0;
  let usable = 0;
  for (const character of text) {
    if (/\s/.test(character)) continue;
    chars++;
    // U+FFFD (caractère de remplacement) et zones à usage privé : texte non décodé.
    if (character === REPLACEMENT_CHARACTER || /\p{Co}/u.test(character)) continue;
    if (USABLE_CHARACTER.test(character)) usable++;
  }
  return { chars, usableRatio: chars === 0 ? 0 : usable / chars };
}

/**
 * Qualité d'un segment, d'après des seuils centralisés.
 *
 * Pour une page de PDF, la quantité de texte compte : une page presque vide est suspecte.
 * Pour une section de DOCX, seule la lisibilité compte : une section courte (un titre et une
 * phrase) est normale, et les sections sont non vides par construction.
 */
export function segmentQuality(
  measure: TextMeasure,
  locator: "page" | "section" = "page",
): ExtractionQuality {
  const thresholds = QUALITY_THRESHOLDS.page;
  if (locator === "section") {
    if (measure.chars === 0) return "empty";
    if (measure.usableRatio < thresholds.poorUsableRatio) return "poor";
    return measure.usableRatio < thresholds.goodUsableRatio ? "partial" : "good";
  }
  if (measure.chars < thresholds.nearlyEmptyChars) return "empty";
  if (measure.usableRatio < thresholds.poorUsableRatio) return "poor";
  if (measure.chars < thresholds.partialChars || measure.usableRatio < thresholds.goodUsableRatio) {
    return "partial";
  }
  return "good";
}
