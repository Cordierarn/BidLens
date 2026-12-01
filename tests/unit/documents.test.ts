import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { EXTRACTION_LIMITS, EXTRACTION_VERSION, QUALITY_THRESHOLDS } from "@/lib/config/extraction";
import { checkFileBeforeUpload } from "@/lib/documents/client-validation";
import { extractDocument } from "@/lib/documents/extract";
import { extractPdfPages } from "@/lib/documents/extract-pdf";
import {
  buildStoragePath,
  cleanOriginalFilename,
  formatFileSize,
  formatFromFilename,
  safeStorageFilename,
  titleFromFilename,
} from "@/lib/documents/filename";
import { DocumentRejection, ExtractionTimeout } from "@/lib/documents/formats";
import { decodeEntities, htmlToBlocks, type Block } from "@/lib/documents/html-blocks";
import { assessPdfText, computeTextStats, summarizeQuality } from "@/lib/documents/quality";
import { segmentBlocks } from "@/lib/documents/segment";
import { measureText, normalizeExtractedText, segmentQuality } from "@/lib/documents/text";
import { inspectDocument } from "@/lib/documents/validate";
import { inflateZipEntry, readZipEntries, ZipError } from "@/lib/documents/zip";
import { buildDocx, buildZip, documentXml } from "../support/docx-builder";
import { fixture, FIXTURES } from "../support/fixtures";
import { buildPdf, textPage } from "../support/pdf-builder";

const MAX = 20 * 1024 * 1024;
const CONTROL = String.fromCharCode(0, 7, 27);

async function rejectionCode(run: () => unknown): Promise<string> {
  try {
    await run();
    return "aucun rejet";
  } catch (error) {
    if (error instanceof DocumentRejection) return error.code;
    throw error;
  }
}

/** Valide puis extrait, comme le fait le serveur. */
async function process(filename: string) {
  const bytes = fixture(filename).build();
  const format = formatFromFilename(filename);
  const inspection = inspectDocument(bytes, { maxBytes: MAX, expectedFormat: format });
  return extractDocument(bytes, inspection.format);
}

describe("noms de fichiers", () => {
  it("déduit le format de l'extension, sans tenir compte de la casse", () => {
    expect(formatFromFilename("Dossier.PDF")).toBe("pdf");
    expect(formatFromFilename("cahier des charges.docx")).toBe("docx");
    for (const name of [
      "rapport.doc",
      "macro.docm",
      "image.png",
      "sans-extension",
      "piege.pdf.exe",
      "",
    ]) {
      expect(formatFromFilename(name), name).toBeNull();
    }
  });

  it("produit un nom d'objet sûr : minuscules, chiffres et tirets, une seule extension", () => {
    expect(safeStorageFilename("Cahier des Charges – Lot n°2 (définitif).PDF", "pdf")).toBe(
      "cahier-des-charges-lot-n-2-definitif.pdf",
    );
    expect(safeStorageFilename("../../etc/passwd.pdf", "pdf")).toBe("passwd.pdf");
    expect(safeStorageFilename("C:\\Users\\x\\secret.docx", "docx")).toBe("secret.docx");
    expect(safeStorageFilename(".htaccess.pdf", "pdf")).toBe("htaccess.pdf");
    expect(safeStorageFilename("rapport.final.v2.pdf", "pdf")).toBe("rapport-final-v2.pdf");
    expect(safeStorageFilename("文件.pdf", "pdf")).toBe("document.pdf");
    expect(safeStorageFilename(`a${CONTROL}b<script>.pdf`, "pdf")).toBe("a-b-script.pdf");
  });

  it("impose l'extension du format validé, quelle que soit celle du fichier", () => {
    expect(safeStorageFilename("contrat.pdf", "docx")).toBe("contrat.docx");
  });

  it("borne la longueur et ne produit jamais de nom vide", () => {
    const long = safeStorageFilename(`${"a".repeat(300)}.pdf`, "pdf");
    expect(long.length).toBeLessThanOrEqual(84);
    expect(safeStorageFilename("----.pdf", "pdf")).toBe("document.pdf");
    for (const name of [long, safeStorageFilename("é è à.pdf", "pdf")]) {
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.(pdf|docx)$/);
    }
  });

  it("construit le chemin imposé {user_id}/{analysis_id}/{nom sûr}", () => {
    expect(buildStoragePath("u1", "a1", "dossier.pdf")).toBe("u1/a1/dossier.pdf");
  });

  it("nettoie le nom d'origine pour l'affichage sans le dénaturer", () => {
    expect(cleanOriginalFilename("  /tmp/Dossier  été 2027.pdf ")).toBe("Dossier été 2027.pdf");
    expect(cleanOriginalFilename(`nom${CONTROL}.pdf`)).toBe("nom.pdf");
    expect(cleanOriginalFilename("x".repeat(400)).length).toBe(255);
    expect(cleanOriginalFilename("")).toBe("document");
    expect(titleFromFilename("RFP MES atelier.docx")).toBe("RFP MES atelier");
  });

  it("affiche les tailles en français", () => {
    expect(formatFileSize(512)).toBe("512 octets");
    expect(formatFileSize(20 * 1024 * 1024)).toBe("20 Mo");
    expect(formatFileSize(1536 * 1024)).toBe("1,5 Mo");
  });
});

describe("contrôles avant envoi (navigateur)", () => {
  it("signale extension, fichier vide et taille excessive", () => {
    expect(checkFileBeforeUpload({ name: "a.pdf", size: 10 }, 100)).toBeNull();
    expect(checkFileBeforeUpload({ name: "a.docx", size: 100 }, 100)).toBeNull();
    expect(checkFileBeforeUpload({ name: "a.txt", size: 10 }, 100)).toBe("extension");
    expect(checkFileBeforeUpload({ name: "a.pdf", size: 0 }, 100)).toBe("empty");
    expect(checkFileBeforeUpload({ name: "a.pdf", size: 101 }, 100)).toBe("tooLarge");
  });
});

describe("lecture ZIP défensive", () => {
  it("liste les entrées et décompresse dans la limite fixée", () => {
    const zip = buildZip([
      { name: "a.txt", data: "bonjour" },
      { name: "dossier/b.txt", data: "x".repeat(5000) },
    ]);
    const entries = readZipEntries(zip, 100);
    expect(entries.map((e) => [e.name, e.uncompressedSize])).toEqual([
      ["a.txt", 7],
      ["dossier/b.txt", 5000],
    ]);
    expect(new TextDecoder().decode(inflateZipEntry(zip, entries[0]!, 1000))).toBe("bonjour");
  });

  it("refuse une archive qui ment sur sa taille décompressée", () => {
    const zip = buildZip([{ name: "bombe.xml", data: "0".repeat(2_000_000), declaredSize: 10 }]);
    const [entry] = readZipEntries(zip, 100);
    expect(entry?.uncompressedSize).toBe(10);
    expect(() => inflateZipEntry(zip, entry!, 100_000)).toThrow(ZipError);
    try {
      inflateZipEntry(zip, entry!, 100_000);
    } catch (error) {
      expect((error as ZipError).reason).toBe("too_large");
    }
  });

  it("refuse trop d'entrées, un fichier non ZIP et une archive tronquée", () => {
    const many = buildZip(Array.from({ length: 30 }, (_, i) => ({ name: `f${i}.txt`, data: "x" })));
    expect(() => readZipEntries(many, 10)).toThrow(/too_many_entries/);
    expect(() => readZipEntries(new TextEncoder().encode("pas un zip"), 10)).toThrow(/not_zip/);
    expect(() => readZipEntries(many.subarray(0, many.length - 40), 100)).toThrow(/corrupted/);
  });

  it("refuse des données compressées invalides", () => {
    const zip = buildZip([{ name: "a.txt", data: "contenu" }]);
    const [entry] = readZipEntries(zip, 10);
    const damaged = Uint8Array.from(zip);
    damaged.fill(0xff, 35, 40);
    expect(() => inflateZipEntry(damaged, entry!, 1000)).toThrow(ZipError);
  });
});

describe("validation autoritative", () => {
  it.each(FIXTURES.map((item) => [item.filename, item.expected, item.description] as const))(
    "%s -> %s (%s)",
    async (filename, expected) => {
      const outcome = await rejectionCode(() => process(filename));
      expect(outcome).toBe(expected === "ok" ? "aucun rejet" : expected);
    },
  );

  it("identifie le format réel d'après le contenu, pas d'après l'extension", () => {
    const pdf = fixture("pdf-texte-valide.pdf").build();
    const docx = fixture("docx-valide.docx").build();
    expect(inspectDocument(pdf, { maxBytes: MAX })).toMatchObject({
      format: "pdf",
      mimeType: "application/pdf",
      sizeBytes: pdf.length,
    });
    expect(inspectDocument(docx, { maxBytes: MAX }).format).toBe("docx");
  });

  it("refuse un contenu qui ne correspond pas au format annoncé", async () => {
    const pdf = fixture("pdf-texte-valide.pdf").build();
    const docx = fixture("docx-valide.docx").build();
    expect(
      await rejectionCode(() => inspectDocument(pdf, { maxBytes: MAX, expectedFormat: "docx" })),
    ).toBe("file_type_invalid");
    expect(
      await rejectionCode(() => inspectDocument(docx, { maxBytes: MAX, expectedFormat: "pdf" })),
    ).toBe("file_type_invalid");
  });

  it("applique la taille maximale sur la taille réelle", async () => {
    const pdf = fixture("pdf-multipage.pdf").build();
    expect(await rejectionCode(() => inspectDocument(pdf, { maxBytes: pdf.length - 1 }))).toBe(
      "file_too_large",
    );
    expect(inspectDocument(pdf, { maxBytes: pdf.length }).sizeBytes).toBe(pdf.length);
  });

  it("refuse un ancien .doc ou un document Office chiffré (signature OLE)", async () => {
    const ole = Uint8Array.from([
      0xd0,
      0xcf,
      0x11,
      0xe0,
      0xa1,
      0xb1,
      0x1a,
      0xe1,
      ...new Array(64).fill(0),
    ]);
    expect(await rejectionCode(() => inspectDocument(ole, { maxBytes: MAX }))).toBe(
      "file_type_invalid",
    );
  });

  it("refuse un DOCX auquel il manque une partie caractéristique", async () => {
    const withoutRels = buildZip([
      { name: "[Content_Types].xml", data: "<Types/>" },
      {
        name: "word/document.xml",
        data: documentXml([{ kind: "paragraph", text: "Texte fictif." }]),
      },
    ]);
    expect(await rejectionCode(() => inspectDocument(withoutRels, { maxBytes: MAX }))).toBe(
      "file_type_invalid",
    );
  });

  it("refuse un DOCX dont le type de contenu principal n'est pas celui d'un document Word", async () => {
    const spreadsheetLike = buildDocx([{ kind: "paragraph", text: "Texte fictif." }], {
      contentTypes:
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    });
    expect(await rejectionCode(() => inspectDocument(spreadsheetLike, { maxBytes: MAX }))).toBe(
      "file_type_invalid",
    );
  });

  it("refuse un projet de macros même si le type de contenu se déclare ordinaire", async () => {
    const hidden = buildDocx([{ kind: "paragraph", text: "Texte fictif." }], {
      extraFiles: [{ name: "word/vbaProject.bin", data: "x" }],
    });
    expect(await rejectionCode(() => inspectDocument(hidden, { maxBytes: MAX }))).toBe(
      "docx_macros_not_allowed",
    );
  });

  it("refuse une bombe de décompression dans le document principal", async () => {
    const huge = "A".repeat(EXTRACTION_LIMITS.docx.maxXmlPartBytes + 1024);
    const bomb = buildDocx([], { documentXml: huge });
    expect(bomb.length).toBeLessThan(200_000);
    expect(await rejectionCode(() => inspectDocument(bomb, { maxBytes: MAX }))).toBe(
      "document_too_long",
    );
  });

  it("refuse une bombe qui annonce une petite taille décompressée", async () => {
    const huge = Buffer.from("A".repeat(EXTRACTION_LIMITS.docx.maxXmlPartBytes + 1024));
    expect(deflateRawSync(huge).length).toBeLessThan(200_000);
    const bomb = buildDocx([], {
      extraFiles: [{ name: "word/document.xml", data: huge, declaredSize: 512 }],
    });
    expect(await rejectionCode(() => inspectDocument(bomb, { maxBytes: MAX }))).toBe(
      "document_too_long",
    );
  });

  it("signale les objets embarqués sans les lire", () => {
    const withObject = buildDocx(
      [{ kind: "paragraph", text: "Document fictif avec un objet embarqué." }],
      {
        extraFiles: [{ name: "word/embeddings/oleObject1.bin", data: "objet fictif" }],
      },
    );
    expect(inspectDocument(withObject, { maxBytes: MAX }).hasEmbeddedObjects).toBe(true);
    expect(
      inspectDocument(fixture("docx-valide.docx").build(), { maxBytes: MAX }).hasEmbeddedObjects,
    ).toBe(false);
  });
});

describe("nettoyage du texte", () => {
  it("retire les caractères de contrôle, dont NUL, sans toucher au contenu", () => {
    const raw = `Article${String.fromCharCode(0)} 1${String.fromCharCode(8)} : délai${String.fromCharCode(27)}`;
    expect(normalizeExtractedText(raw)).toBe("Article 1 : délai");
  });

  it("réduit les espaces et les lignes vides, en conservant les sauts de ligne", () => {
    const nbsp = String.fromCharCode(0xa0);
    expect(
      normalizeExtractedText(
        `  Titre  \r\n\r\n\r\n\r\nLigne${nbsp}${nbsp}une \t suite\rLigne deux  `,
      ),
    ).toBe("Titre\n\nLigne une suite\nLigne deux");
  });

  it("convertit sauts de page et séparateurs Unicode en sauts de ligne", () => {
    const text = `a${String.fromCharCode(12)}b${String.fromCodePoint(0x2028)}c${String.fromCodePoint(0x2029)}d`;
    expect(normalizeExtractedText(text)).toBe("a\nb\nc\nd");
  });

  it("ne corrige ni ne reformule : césures, casse, ponctuation et accents sont conservés", () => {
    const text = "Le titu-\nlaire DOIT fournir : « une attestation » (art. 4.2) — 12 % ; 3 000 €.";
    expect(normalizeExtractedText(text)).toBe(text);
  });

  it("normalise en NFC pour que la recherche d'un extrait soit fiable", () => {
    const decomposed = `e${String.fromCodePoint(0x301)}te${String.fromCodePoint(0x301)}`;
    expect(normalizeExtractedText(decomposed)).toBe("été");
  });
});

describe("mesure de qualité", () => {
  it("compte les caractères non blancs et la part exploitable", () => {
    expect(measureText("  ab  cd\n")).toEqual({ chars: 4, usableRatio: 1 });
    expect(measureText("")).toEqual({ chars: 0, usableRatio: 0 });
    const garbled =
      "ab" + String.fromCodePoint(0xfffd).repeat(6) + String.fromCodePoint(0xe000).repeat(2);
    expect(measureText(garbled)).toEqual({ chars: 10, usableRatio: 0.2 });
  });

  it("classe un segment selon des seuils centralisés", () => {
    const t = QUALITY_THRESHOLDS.page;
    expect(segmentQuality({ chars: t.nearlyEmptyChars - 1, usableRatio: 1 })).toBe("empty");
    expect(segmentQuality({ chars: 500, usableRatio: t.poorUsableRatio - 0.01 })).toBe("poor");
    expect(segmentQuality({ chars: t.partialChars - 1, usableRatio: 1 })).toBe("partial");
    expect(segmentQuality({ chars: 500, usableRatio: t.goodUsableRatio - 0.01 })).toBe("partial");
    expect(segmentQuality({ chars: 500, usableRatio: 0.99 })).toBe("good");
  });

  it("ne pénalise pas une section courte d'un DOCX : seule la lisibilité compte", () => {
    expect(segmentQuality({ chars: 12, usableRatio: 1 }, "section")).toBe("good");
    expect(segmentQuality({ chars: 12, usableRatio: 1 }, "page")).toBe("empty");
    expect(segmentQuality({ chars: 500, usableRatio: 0.7 }, "section")).toBe("partial");
    expect(segmentQuality({ chars: 500, usableRatio: 0.3 }, "section")).toBe("poor");
    expect(segmentQuality({ chars: 0, usableRatio: 0 }, "section")).toBe("empty");
  });

  it("résume la qualité d'un document", () => {
    expect(summarizeQuality([]).overall).toBe("empty");
    expect(summarizeQuality(Array(10).fill("good")).overall).toBe("good");
    expect(summarizeQuality([...Array(8).fill("good"), "empty", "empty"]).overall).toBe("partial");
    expect(summarizeQuality(["good", "poor", "empty", "empty"])).toEqual({
      overall: "poor",
      counts: { good: 1, partial: 0, poor: 1, empty: 2 },
    });
  });
});

describe("détection d'un PDF probablement scanné", () => {
  const dense =
    "Le titulaire doit fournir une attestation de qualification avant le démarrage. ".repeat(6);

  it("accepte un PDF textuel normal", () => {
    const result = assessPdfText([dense, dense, dense]);
    expect(result).toMatchObject({ probablyScanned: false, reasons: [] });
    expect(result.stats.segmentCount).toBe(3);
    expect(result.stats.nearlyEmptyRatio).toBe(0);
  });

  it("ne se limite pas à l'absence totale de texte", () => {
    // Du texte existe sur chaque page, mais bien trop peu : filigrane ou numéro de page.
    const result = assessPdfText(Array(20).fill("Page scannée 12"));
    expect(result.stats.totalChars).toBeGreaterThan(QUALITY_THRESHOLDS.pdf.minTotalChars);
    expect(result.probablyScanned).toBe(true);
    expect(result.reasons).toContain("average_chars_per_page_below_minimum");
    expect(result.reasons).toContain("too_many_nearly_empty_pages");
  });

  it("détecte un document sans aucun texte", () => {
    expect(assessPdfText(["", "", ""]).reasons).toEqual([
      "total_chars_below_minimum",
      "average_chars_per_page_below_minimum",
      "too_many_nearly_empty_pages",
    ]);
  });

  it("détecte une majorité de pages vides malgré une page de garde bien remplie", () => {
    const result = assessPdfText([dense.repeat(4), "", "", "", "", "", ""]);
    expect(result.stats.averageCharsPerSegment).toBeGreaterThan(
      QUALITY_THRESHOLDS.pdf.minAverageCharsPerPage,
    );
    expect(result.reasons).toEqual(["too_many_nearly_empty_pages"]);
  });

  it("tolère une minorité de pages sans texte (annexes scannées)", () => {
    expect(assessPdfText([dense, dense, "", dense, "", dense]).probablyScanned).toBe(false);
  });

  it("détecte un texte mal décodé (police sans table de correspondance)", () => {
    const unreadable = String.fromCodePoint(0xfffd).repeat(900);
    expect(assessPdfText([unreadable, unreadable]).reasons).toEqual(["usable_ratio_below_minimum"]);
  });

  it("calcule des statistiques explicables", () => {
    expect(computeTextStats(["abcd", ""])).toEqual({
      segmentCount: 2,
      totalChars: 4,
      averageCharsPerSegment: 2,
      nearlyEmptyRatio: 1,
      usableRatio: 1,
    });
  });
});

describe("extraction PDF", () => {
  it("extrait page par page, numérotation continue à partir de 1", async () => {
    const result = await process("pdf-multipage.pdf");
    expect(result).toMatchObject({
      format: "pdf",
      locatorType: "page",
      extractionVersion: EXTRACTION_VERSION,
    });
    expect(result.segments.map((s) => s.number)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    result.segments.forEach((segment, index) => {
      expect(segment.text).toContain(`Dossier fictif — page ${index + 1}`);
      expect(segment.quality).toBe("good");
    });
  });

  it("restitue le texte exact, accents compris, pour que les citations soient vérifiables", async () => {
    const result = await process("pdf-texte-valide.pdf");
    expect(result.segments[0]?.text).toContain(
      "Délai d'exécution : douze semaines à réception de la commande.",
    );
    expect(result.segments[1]?.text).toContain(
      "Pénalités de retard : 500 euros par jour calendaire.",
    );
    expect(result.segments[0]?.text).not.toContain("Pénalités");
  });

  it("conserve les pages sans texte pour préserver la numérotation du document", async () => {
    const result = await process("pdf-pages-mixtes.pdf");
    expect(result.segments.map((s) => s.quality)).toEqual([
      "good",
      "good",
      "empty",
      "good",
      "empty",
      "good",
    ]);
    expect(result.segments[2]?.text).toBe("");
    expect(result.segments[3]?.text).toContain("page 4");
  });

  it("traite 120 pages et retrouve le repère de chacune", async () => {
    const result = await process("pdf-nombreuses-pages.pdf");
    expect(result.segments).toHaveLength(120);
    expect(result.segments[119]?.text).toContain("Repère de contrôle 120");
    expect(result.segments[59]?.text).toContain("Repère de contrôle 60");
  });

  it("refuse un PDF dépassant le nombre maximal de pages, sans l'extraire", async () => {
    const pages = Array.from(
      { length: EXTRACTION_LIMITS.maxPdfPages + 1 },
      (): { kind: "blank" } => ({
        kind: "blank",
      }),
    );
    expect(await rejectionCode(() => extractPdfPages(buildPdf(pages)))).toBe("document_too_long");
  });

  it("interrompt l'extraction lorsque la durée maximale est dépassée", async () => {
    const pdf = buildPdf([textPage(1), textPage(2)]);
    await expect(extractPdfPages(pdf, { deadline: Date.now() - 1 })).rejects.toBeInstanceOf(
      ExtractionTimeout,
    );
  });

  it("ne modifie pas les octets fournis", async () => {
    const pdf = fixture("pdf-texte-valide.pdf").build();
    const copy = Uint8Array.from(pdf);
    await extractPdfPages(pdf);
    expect(Buffer.compare(Buffer.from(pdf), Buffer.from(copy))).toBe(0);
  });
});

describe("structure DOCX", () => {
  it("décode les entités et ignore les attributs (liens, images, scripts)", () => {
    expect(decodeEntities("A &amp; B &lt;3 &#233;t&#xE9; &nbsp;&inconnue;")).toBe(
      "A & B <3 été  &inconnue;",
    );
    const blocks = htmlToBlocks(
      '<p>Voir <a href="https://malveillant.test/x">le site</a> <img src="https://malveillant.test/p.png"/> ici.</p>',
    );
    expect(blocks).toEqual([{ kind: "paragraph", text: "Voir le site ici." }]);
  });

  it("restitue titres, paragraphes, listes imbriquées et tableaux dans l'ordre", () => {
    const html =
      "<h1>Objet</h1><p>Intro.</p><ul><li>Un<ul><li>Un bis</li></ul></li><li>Deux</li></ul>" +
      "<ol><li>Premier</li><li>Second</li></ol>" +
      "<table><tr><th><p>Pièce</p></th><th><p>Statut</p></th></tr><tr><td><p>Attestation</p></td><td><p>Obligatoire</p></td></tr></table>" +
      "<h2>Suite</h2><p>Fin.</p>";
    expect(htmlToBlocks(html)).toEqual<Block[]>([
      { kind: "heading", level: 1, text: "Objet" },
      { kind: "paragraph", text: "Intro." },
      { kind: "list_item", text: "- Un" },
      { kind: "list_item", text: "  - Un bis" },
      { kind: "list_item", text: "- Deux" },
      { kind: "list_item", text: "1. Premier" },
      { kind: "list_item", text: "2. Second" },
      { kind: "table", text: "Pièce | Statut\nAttestation | Obligatoire" },
      { kind: "heading", level: 2, text: "Suite" },
      { kind: "paragraph", text: "Fin." },
    ]);
  });
});

describe("segmentation en sections", () => {
  const config = { maxHeadingLevel: 3, targetChars: 120, hardMaxChars: 200 };
  const p = (text: string): Block => ({ kind: "paragraph", text });
  const h = (level: number, text: string): Block => ({ kind: "heading", level, text });

  it("ouvre une section à chaque titre et garde le titre avec son contenu", () => {
    const sections = segmentBlocks(
      [h(1, "Objet"), p("Texte A."), h(2, "Délais"), p("Texte B.")],
      config,
    );
    expect(sections).toEqual(["Objet\n\nTexte A.", "Délais\n\nTexte B."]);
  });

  it("regroupe des titres consécutifs avec le contenu qui les suit", () => {
    const sections = segmentBlocks([h(1, "Partie 1"), h(2, "Article 1"), p("Texte.")], config);
    expect(sections).toEqual(["Partie 1\n\nArticle 1\n\nTexte."]);
  });

  it("ne coupe pas sur un titre de niveau trop profond", () => {
    const sections = segmentBlocks([p("Avant."), h(4, "Détail"), p("Après.")], config);
    expect(sections).toEqual(["Avant.\n\nDétail\n\nAprès."]);
  });

  it("clôt la section avant le bloc qui ferait dépasser la taille visée", () => {
    const a = "A".repeat(70);
    const b = "B".repeat(70);
    expect(segmentBlocks([p(a), p(b), p("C")], config)).toEqual([a, `${b}\n\nC`]);
  });

  it("découpe un bloc isolé trop long, de préférence à un saut de ligne", () => {
    const long = `${"mot ".repeat(40).trim()}\n${"fin ".repeat(40).trim()}`;
    const sections = segmentBlocks([{ kind: "table", text: long }], config);
    expect(sections.length).toBeGreaterThan(1);
    expect(sections.every((s) => s.length <= config.hardMaxChars)).toBe(true);
    expect(sections.join(" ").replace(/\s+/g, " ")).toBe(long.replace(/\s+/g, " "));
  });

  it("joint les éléments de liste par un simple saut de ligne", () => {
    const blocks: Block[] = [
      p("Liste :"),
      { kind: "list_item", text: "- a" },
      { kind: "list_item", text: "- b" },
    ];
    expect(segmentBlocks(blocks, config)).toEqual(["Liste :\n\n- a\n- b"]);
  });

  it("ne produit aucune section vide et n'en produit aucune pour un document vide", () => {
    expect(segmentBlocks([], config)).toEqual([]);
    expect(segmentBlocks([h(1, "Titre seul")], config)).toEqual(["Titre seul"]);
  });

  it("est déterministe : mêmes blocs, mêmes sections", () => {
    const blocks = Array.from({ length: 40 }, (_, i) =>
      i % 5 === 0 ? h(2, `Article ${i}`) : p(`Texte ${i}. `.repeat(6)),
    );
    expect(segmentBlocks(blocks, config)).toEqual(segmentBlocks(blocks, config));
  });
});

describe("extraction DOCX", () => {
  it("produit des sections numérotées, sans prétendre connaître les pages", async () => {
    const result = await process("docx-titres-listes.docx");
    expect(result).toMatchObject({
      format: "docx",
      locatorType: "section",
      extractionVersion: EXTRACTION_VERSION,
    });
    expect(result.segments.map((s) => s.number)).toEqual([1, 2, 3, 4]);
    expect(result.segments.map((s) => s.quality)).toEqual(["good", "good", "good", "good"]);
    expect(result.segments[0]?.text).toBe(
      "Règlement de consultation fictif\n\nDocument de démonstration entièrement inventé, sans lien avec un marché réel.",
    );
    expect(result.segments[1]?.text).toContain("Objet du marché");
    expect(result.segments[1]?.text).toContain(
      "- Automates programmables\n- Supervision SCADA\n- Réseau industriel",
    );
    expect(result.segments[2]?.text).toContain(
      "1. Études d'exécution\n2. Réalisation en atelier\n3. Mise en service sur site",
    );
    expect(result.segments[3]?.text).toBe(
      "Délais\n\nLe délai d'exécution est fixé à douze semaines à compter de la notification.",
    );
  });

  it("restitue les tableaux ligne par ligne", async () => {
    const result = await process("docx-tableaux.docx");
    const text = result.segments.map((s) => s.text).join("\n");
    expect(text).toContain(
      "Pièce | Caractère | Format\nAttestation d'assurance | Obligatoire | PDF",
    );
    expect(text).toContain("Mémoire technique | Obligatoire | PDF, 20 pages maximum");
  });

  it("produit exactement les mêmes sections à chaque extraction du même document", async () => {
    const first = await process("docx-titres-listes.docx");
    const second = await process("docx-titres-listes.docx");
    expect(second.segments).toEqual(first.segments);
  });

  it("découpe un long document sans titres en sections bornées et ordonnées", async () => {
    const paragraphs = Array.from({ length: 80 }, (_, i) => ({
      kind: "paragraph" as const,
      text: `Paragraphe fictif numéro ${i + 1}. ${"Le titulaire respecte les prescriptions du présent article. ".repeat(4)}`,
    }));
    const bytes = buildDocx(paragraphs);
    const result = await extractDocument(bytes, inspectDocument(bytes, { maxBytes: MAX }).format);
    expect(result.segments.length).toBeGreaterThan(3);
    expect(result.segments.every((s) => s.text.length <= 3200)).toBe(true);
    const joined = result.segments.map((s) => s.text).join("\n");
    expect(joined.indexOf("numéro 1.")).toBeLessThan(joined.indexOf("numéro 40."));
    expect(joined.indexOf("numéro 40.")).toBeLessThan(joined.indexOf("numéro 80."));
    expect(joined.match(/Paragraphe fictif numéro/g)).toHaveLength(80);
  });

  it("n'insère aucune image ni donnée binaire dans le texte", async () => {
    const result = await process("docx-valide.docx");
    expect(result.segments.map((s) => s.text).join("")).not.toMatch(/data:|base64|<img/);
  });
});
