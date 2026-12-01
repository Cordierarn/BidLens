import {
  buildDocx,
  buildZip,
  DOCM_MAIN_TYPE,
  contentTypesXml,
  type DocxBlock,
} from "./docx-builder.ts";
import { buildPdf, fictionalParagraph, textPage, type PdfPageSpec } from "./pdf-builder.ts";

/**
 * Jeu de documents FICTIFS pour les tests et la recette. Tout le contenu est inventé.
 * `expected` : `ok` si le document doit être accepté, sinon le code de rejet attendu.
 */
export type Fixture = {
  filename: string;
  description: string;
  expected: "ok" | string;
  build: () => Uint8Array;
};

const ascii = (text: string) => Uint8Array.from(Buffer.from(text, "utf8"));

const range = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

const scanPages = (count: number): PdfPageSpec[] => range(count).map(() => ({ kind: "image" }));

const sentence = (seed: number) => fictionalParagraph(seed, 36).join(" ");

const richDocx: DocxBlock[] = [
  { kind: "heading", level: 1, text: "Règlement de consultation fictif" },
  {
    kind: "paragraph",
    text: "Document de démonstration entièrement inventé, sans lien avec un marché réel.",
  },
  { kind: "heading", level: 2, text: "Objet du marché" },
  { kind: "paragraph", text: sentence(1) },
  { kind: "bullets", items: ["Automates programmables", "Supervision SCADA", "Réseau industriel"] },
  { kind: "heading", level: 2, text: "Déroulement" },
  {
    kind: "numbered",
    items: ["Études d'exécution", "Réalisation en atelier", "Mise en service sur site"],
  },
  { kind: "heading", level: 2, text: "Délais" },
  {
    kind: "paragraph",
    text: "Le délai d'exécution est fixé à douze semaines à compter de la notification.",
  },
];

const tableDocx: DocxBlock[] = [
  { kind: "heading", level: 1, text: "Pièces à fournir (fictif)" },
  { kind: "paragraph", text: "Le candidat remet les pièces listées dans le tableau ci-dessous." },
  {
    kind: "table",
    rows: [
      ["Pièce", "Caractère", "Format"],
      ["Attestation d'assurance", "Obligatoire", "PDF"],
      ["Mémoire technique", "Obligatoire", "PDF, 20 pages maximum"],
      ["Références de moins de trois ans", "Recommandé", "Libre"],
    ],
  },
  { kind: "paragraph", text: sentence(4) },
];

export const FIXTURES: Fixture[] = [
  // ----- PDF
  {
    filename: "pdf-texte-valide.pdf",
    description: "PDF texte de 2 pages",
    expected: "ok",
    build: () =>
      buildPdf([
        textPage(1, ["Délai d'exécution : douze semaines à réception de la commande."]),
        textPage(2, ["Pénalités de retard : 500 euros par jour calendaire."]),
      ]),
  },
  {
    filename: "pdf-multipage.pdf",
    description: "PDF texte de 12 pages",
    expected: "ok",
    build: () => buildPdf(range(12).map((n) => textPage(n))),
  },
  {
    filename: "pdf-nombreuses-pages.pdf",
    description: "PDF texte de 120 pages au contenu contrôlé",
    expected: "ok",
    build: () => buildPdf(range(120).map((n) => textPage(n, [`Repère de contrôle ${n}`]))),
  },
  {
    filename: "pdf-pages-mixtes.pdf",
    description: "PDF de 6 pages dont 2 sans texte (annexes scannées simulées)",
    expected: "ok",
    build: () =>
      buildPdf([
        textPage(1),
        textPage(2),
        { kind: "image" },
        textPage(4),
        { kind: "image" },
        textPage(6),
      ]),
  },
  {
    filename: "pdf-vide.pdf",
    description: "Fichier de zéro octet",
    expected: "file_empty",
    build: () => new Uint8Array(0),
  },
  {
    filename: "pdf-presque-vide.pdf",
    description: "PDF d'une page ne contenant que quelques caractères",
    expected: "pdf_no_text",
    build: () => buildPdf([{ kind: "text", lines: ["Annexe 1"] }]),
  },
  {
    filename: "pdf-scan-simule.pdf",
    description: "PDF de 5 pages ne contenant que des images (scan simulé)",
    expected: "pdf_no_text",
    build: () => buildPdf(scanPages(5)),
  },
  {
    filename: "pdf-scan-avec-page-de-garde.pdf",
    description: "PDF de 8 pages : une page de garde textuelle, puis 7 pages d'images",
    expected: "pdf_no_text",
    build: () => buildPdf([textPage(1), ...scanPages(7)]),
  },
  {
    filename: "pdf-faux.pdf",
    description: "Fichier texte renommé en .pdf",
    expected: "file_type_invalid",
    build: () => ascii("Ceci est un simple fichier texte renommé en .pdf.\n"),
  },
  {
    filename: "pdf-corrompu.pdf",
    description: "En-tête PDF valide suivi de données illisibles",
    expected: "file_corrupted",
    build: () => ascii(`%PDF-1.4\n${"données illisibles sans structure ".repeat(40)}\n`),
  },
  // ----- DOCX
  {
    filename: "docx-valide.docx",
    description: "DOCX simple",
    expected: "ok",
    build: () =>
      buildDocx([
        {
          kind: "paragraph",
          text: "Cahier des charges fictif pour la modernisation d'une supervision.",
        },
        { kind: "paragraph", text: sentence(2) },
      ]),
  },
  {
    filename: "docx-titres-listes.docx",
    description: "DOCX avec titres, listes à puces et listes numérotées",
    expected: "ok",
    build: () => buildDocx(richDocx),
  },
  {
    filename: "docx-tableaux.docx",
    description: "DOCX avec un tableau",
    expected: "ok",
    build: () => buildDocx(tableDocx),
  },
  {
    filename: "docx-vide.docx",
    description: "DOCX valide sans aucun texte",
    expected: "document_empty",
    build: () => buildDocx([]),
  },
  {
    filename: "docx-faux.docx",
    description: "Fichier texte renommé en .docx",
    expected: "file_type_invalid",
    build: () => ascii("Ceci est un simple fichier texte renommé en .docx.\n"),
  },
  {
    filename: "docx-archive-non-docx.docx",
    description: "Archive ZIP valide qui n'est pas un document Word",
    expected: "file_type_invalid",
    build: () =>
      buildZip([
        { name: "lisez-moi.txt", data: "Archive fictive sans document Word." },
        { name: "donnees/tableau.csv", data: "a;b;c\n1;2;3\n" },
      ]),
  },
  {
    filename: "docx-corrompu.docx",
    description: "DOCX tronqué (répertoire central manquant)",
    expected: "file_corrupted",
    build: () => {
      const valid = buildDocx(richDocx);
      return valid.subarray(0, Math.floor(valid.length * 0.6));
    },
  },
  {
    filename: "docx-xml-illisible.docx",
    description: "Archive DOCX complète dont le document principal n'est pas du XML valide",
    expected: "file_corrupted",
    build: () => buildDocx([], { documentXml: "<w:document><w:body><w:p>balise jamais fermée" }),
  },
  {
    filename: "docx-macros.docx",
    description: "Document Word contenant un projet de macros",
    expected: "docx_macros_not_allowed",
    build: () =>
      buildDocx(richDocx, {
        contentTypes: contentTypesXml(DOCM_MAIN_TYPE),
        extraFiles: [{ name: "word/vbaProject.bin", data: "contenu fictif, non exécutable" }],
      }),
  },
];

export function fixture(filename: string): Fixture {
  const found = FIXTURES.find((item) => item.filename === filename);
  if (!found) throw new Error(`fixture inconnue : ${filename}`);
  return found;
}
