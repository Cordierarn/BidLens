import { CITATION_RULES } from "@/lib/config/analysis";
import type { CitationStats, FactSource, MatchMethod, Segment, VerificationStatus } from "./types";

/**
 * Vérification des citations.
 *
 * Une citation n'est jamais crue parce que le modèle la fournit : elle doit être retrouvée
 * dans le texte extrait du document, au repère annoncé ou sur un repère directement voisin.
 * Aucune correspondance approximative n'est acceptée : soit l'extrait est présent à
 * l'identique, soit il l'est après une normalisation strictement typographique.
 */

const chars = (...codePoints: number[]) => codePoints.map((c) => String.fromCodePoint(c)).join("");
const charClass = (...codePoints: number[]) => new RegExp(`[${chars(...codePoints)}]`, "g");

// Apostrophes et guillemets simples typographiques, accent grave, accent aigu, prime.
const SINGLE_QUOTES = charClass(0x2018, 0x2019, 0x201a, 0x201b, 0x2032, 0x60, 0xb4);
// Guillemets doubles typographiques et chevrons.
const DOUBLE_QUOTES = charClass(0x201c, 0x201d, 0x201e, 0x201f, 0x2033, 0xab, 0xbb);
// Tirets : trait d'union insécable, signe moins, demi-cadratin, cadratin, barre horizontale.
const DASHES = charClass(0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212);
// Césure conditionnelle et caractères de largeur nulle.
const INVISIBLE = charClass(0xad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff);
const ELLIPSIS = new RegExp(chars(0x2026), "g");

/**
 * Normalisation strictement typographique, appliquée à l'identique à l'extrait et au texte :
 * forme Unicode compatible, casse, apostrophes, guillemets, tirets, points de suspension,
 * césures de fin de ligne et espaces. Aucun mot n'est ajouté, retiré ou remplacé.
 */
export function normalizeForMatch(text: string): string {
  return (
    text
      .normalize("NFKC")
      .replace(INVISIBLE, "")
      .replace(SINGLE_QUOTES, "'")
      .replace(DOUBLE_QUOTES, '"')
      .replace(DASHES, "-")
      .replace(ELLIPSIS, "...")
      // Mot coupé en fin de ligne : « titu-\nlaire » -> « titulaire ».
      .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, "$1$2")
      .replace(/\s+/g, " ")
      .replace(/ ?" ?/g, '"')
      .trim()
      .toLowerCase()
  );
}

export type CitationCheck = Pick<FactSource, "status" | "method" | "matched_locator">;

const rejected = (method: MatchMethod): CitationCheck => ({
  status: "UNVERIFIED",
  method,
  matched_locator: null,
});

/** Index des segments, avec leur version normalisée calculée une seule fois. */
export class SegmentIndex {
  private readonly raw = new Map<number, string>();
  private readonly normalized = new Map<number, string>();

  constructor(segments: readonly Segment[]) {
    for (const segment of segments) this.raw.set(segment.number, segment.text);
  }

  has(locator: number): boolean {
    return this.raw.has(locator);
  }

  text(locator: number): string | undefined {
    return this.raw.get(locator);
  }

  normalizedText(locator: number): string | undefined {
    const raw = this.raw.get(locator);
    if (raw === undefined) return undefined;
    let value = this.normalized.get(locator);
    if (value === undefined) {
      value = normalizeForMatch(raw);
      this.normalized.set(locator, value);
    }
    return value;
  }
}

export function verifyCitation(index: SegmentIndex, locator: number, quote: string): CitationCheck {
  const needle = normalizeForMatch(quote);
  if (needle.length < CITATION_RULES.minQuoteChars) return rejected("quote_too_short");
  if (!index.has(locator)) return rejected("locator_unknown");

  if (index.text(locator)!.includes(quote)) {
    return { status: "VERIFIED_EXACT", method: "exact", matched_locator: null };
  }
  if (index.normalizedText(locator)!.includes(needle)) {
    return { status: "VERIFIED_NORMALIZED", method: "normalized", matched_locator: null };
  }

  // L'extraction peut décaler légèrement un passage : on examine les repères adjacents.
  for (let distance = 1; distance <= CITATION_RULES.neighborDistance; distance++) {
    for (const neighbor of [locator - distance, locator + distance]) {
      if (!index.has(neighbor)) continue;
      if (index.text(neighbor)!.includes(quote)) {
        return { status: "VERIFIED_NEIGHBOR", method: "neighbor_exact", matched_locator: neighbor };
      }
      if (index.normalizedText(neighbor)!.includes(needle)) {
        return {
          status: "VERIFIED_NEIGHBOR",
          method: "neighbor_normalized",
          matched_locator: neighbor,
        };
      }
    }
  }

  // Passage à cheval sur deux repères consécutifs.
  for (const [first, second] of [
    [locator - 1, locator],
    [locator, locator + 1],
  ] as const) {
    const a = index.normalizedText(first);
    const b = index.normalizedText(second);
    if (a !== undefined && b !== undefined && `${a} ${b}`.includes(needle)) {
      return { status: "VERIFIED_NEIGHBOR", method: "neighbor_span", matched_locator: first };
    }
  }

  return rejected("not_found");
}

export function verifySource(index: SegmentIndex, locator: number, quote: string): FactSource {
  return { locator, quote, ...verifyCitation(index, locator, quote) };
}

const RANK: Record<VerificationStatus, number> = {
  VERIFIED_EXACT: 3,
  VERIFIED_NORMALIZED: 2,
  VERIFIED_NEIGHBOR: 1,
  UNVERIFIED: 0,
};

/** Statut d'un fait : celui de sa meilleure source. Sans source, le fait n'est pas vérifié. */
export function bestStatus(sources: readonly FactSource[]): VerificationStatus {
  let best: VerificationStatus = "UNVERIFIED";
  for (const source of sources) if (RANK[source.status] > RANK[best]) best = source.status;
  return best;
}

export function citationStats(sources: readonly FactSource[]): CitationStats {
  const stats = { produced: sources.length, exact: 0, normalized: 0, neighbor: 0, rejected: 0 };
  for (const source of sources) {
    if (source.status === "VERIFIED_EXACT") stats.exact++;
    else if (source.status === "VERIFIED_NORMALIZED") stats.normalized++;
    else if (source.status === "VERIFIED_NEIGHBOR") stats.neighbor++;
    else stats.rejected++;
  }
  const verified = stats.produced - stats.rejected;
  return { ...stats, verified_rate: stats.produced === 0 ? 1 : verified / stats.produced };
}
