/**
 * Fabrique de PDF fictifs pour les tests : PDF 1.4 minimal, non compressé, police Helvetica.
 * Aucun contenu réel : uniquement du texte inventé.
 */

export type PdfPageSpec =
  | { kind: "text"; lines: string[] }
  | { kind: "blank" }
  /** Page ne contenant qu'une image (simule une page scannée, sans couche de texte). */
  | { kind: "image" };

/** Caractères typographiques absents du Latin-1 mais présents dans l'encodage WinAnsi des PDF. */
const WIN_ANSI: Record<string, number> = {
  "€": 0x80,
  "…": 0x85,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "–": 0x96,
  "—": 0x97,
  œ: 0x9c,
};

function toWinAnsi(text: string): string {
  return Array.from(text, (character) => {
    const code = WIN_ANSI[character];
    return code === undefined ? character : String.fromCharCode(code);
  }).join("");
}

function escapePdfString(text: string): string {
  return toWinAnsi(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function contentStream(page: PdfPageSpec): string {
  if (page.kind === "blank") return "";
  if (page.kind === "image") return "q 500 0 0 700 50 60 cm /Im0 Do Q";
  const lines = page.lines.map(
    (line, index) => `${index === 0 ? "" : "0 -16 Td "}(${escapePdfString(line)}) Tj`,
  );
  return `BT /F1 11 Tf 56 770 Td ${lines.join(" ")} ET`;
}

/** Construit un PDF. Les lignes sont encodées en Latin-1 (WinAnsi) : accents français pris en charge. */
export function buildPdf(pages: PdfPageSpec[]): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = add("");
  const pagesId = add("");
  const fontId = add(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  // Image 2x2 en niveaux de gris, non compressée.
  const imageData = "\x30\x90\xc0\xf0";
  const imageId = add(
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imageData.length} >>\nstream\n${imageData}\nendstream`,
  );

  const pageIds: number[] = [];
  for (const page of pages) {
    const stream = contentStream(page);
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R ` +
          `/Resources << /Font << /F1 ${fontId} 0 R >> /XObject << /Im0 ${imageId} 0 R >> >> >>`,
      ),
    );
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let output = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(output.length);
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = output.length;
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Uint8Array.from(Buffer.from(output, "latin1"));
}

/** Paragraphe fictif reproductible, d'environ `words` mots. */
export function fictionalParagraph(seed: number, words = 60): string[] {
  const vocabulary = [
    "le titulaire",
    "doit fournir",
    "une attestation",
    "de qualification",
    "avant le",
    "démarrage des travaux",
    "la supervision",
    "de la station",
    "sera livrée",
    "en deux lots",
    "les automates",
    "communiquent en",
    "protocole ouvert",
    "la recette",
    "est prononcée",
    "après essais",
    "sur site",
    "le délai",
    "d'exécution",
    "est fixé à",
    "douze semaines",
  ];
  const lines: string[] = [];
  let line: string[] = [];
  for (let index = 0; index < words; index++) {
    line.push(vocabulary[(seed * 7 + index * 3) % vocabulary.length] ?? "exigence");
    if (line.length === 6) {
      lines.push(line.join(" "));
      line = [];
    }
  }
  if (line.length > 0) lines.push(line.join(" "));
  return lines;
}

export function textPage(pageNumber: number, extraLines: string[] = []): PdfPageSpec {
  return {
    kind: "text",
    lines: [
      `Dossier fictif — page ${pageNumber}`,
      ...fictionalParagraph(pageNumber),
      ...extraLines,
    ],
  };
}
