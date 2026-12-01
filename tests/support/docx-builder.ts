import { crc32, deflateRawSync } from "node:zlib";

/**
 * Fabrique d'archives ZIP et de DOCX fictifs pour les tests. Aucun contenu réel.
 */

export type ZipFileSpec = {
  name: string;
  data: string | Uint8Array;
  /** Force la taille décompressée annoncée (pour simuler une archive mensongère). */
  declaredSize?: number;
  /** Stocke sans compresser. */
  store?: boolean;
};

export function buildZip(files: ZipFileSpec[]): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const raw =
      typeof file.data === "string" ? Buffer.from(file.data, "utf8") : Buffer.from(file.data);
    const compressed = file.store ? raw : deflateRawSync(raw);
    const method = file.store ? 0 : 8;
    const checksum = crc32(raw);
    const declared = file.declaredSize ?? raw.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);

  return Uint8Array.from(Buffer.concat([...localParts, centralDirectory, end]));
}

export type DocxBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "bullets"; items: string[] }
  | { kind: "numbered"; items: string[] }
  | { kind: "table"; rows: string[][] };

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const run = (text: string) => `<w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;

function paragraph(text: string, properties = ""): string {
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}${run(text)}</w:p>`;
}

function renderBlock(block: DocxBlock): string {
  switch (block.kind) {
    case "heading":
      return paragraph(block.text, `<w:pStyle w:val="Heading${block.level}"/>`);
    case "paragraph":
      return paragraph(block.text);
    case "bullets":
    case "numbered": {
      const numId = block.kind === "bullets" ? 1 : 2;
      return block.items
        .map((item) =>
          paragraph(item, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>`),
        )
        .join("");
    }
    case "table":
      return `<w:tbl>${block.rows
        .map(
          (row) => `<w:tr>${row.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join("")}</w:tr>`,
        )
        .join("")}</w:tbl>`;
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export const DOCX_MAIN_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
export const DOCM_MAIN_TYPE = "application/vnd.ms-word.document.macroEnabled.main+xml";

export function contentTypesXml(mainType = DOCX_MAIN_TYPE): string {
  return (
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="${mainType}"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `</Types>`
  );
}

const ROOT_RELS =
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`;

const DOCUMENT_RELS =
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
  `</Relationships>`;

const STYLES =
  `${HEAD}<w:styles ${NS}>` +
  [1, 2, 3]
    .map(
      (level) =>
        `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/></w:style>`,
    )
    .join("") +
  `</w:styles>`;

const NUMBERING =
  `${HEAD}<w:numbering ${NS}>` +
  `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>` +
  `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
  `<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>` +
  `</w:numbering>`;

export function documentXml(blocks: DocxBlock[]): string {
  return `${HEAD}<w:document ${NS}><w:body>${blocks.map(renderBlock).join("")}<w:sectPr/></w:body></w:document>`;
}

/** Construit un DOCX minimal valide. `extraFiles` permet d'ajouter ou de remplacer des parties. */
export function buildDocx(
  blocks: DocxBlock[],
  options: {
    extraFiles?: ZipFileSpec[];
    contentTypes?: string;
    documentXml?: string | Uint8Array;
  } = {},
): Uint8Array {
  const files: ZipFileSpec[] = [
    { name: "[Content_Types].xml", data: options.contentTypes ?? contentTypesXml() },
    { name: "_rels/.rels", data: ROOT_RELS },
    { name: "word/document.xml", data: options.documentXml ?? documentXml(blocks) },
    { name: "word/_rels/document.xml.rels", data: DOCUMENT_RELS },
    { name: "word/styles.xml", data: STYLES },
    { name: "word/numbering.xml", data: NUMBERING },
  ];
  for (const extra of options.extraFiles ?? []) {
    const index = files.findIndex((file) => file.name === extra.name);
    if (index >= 0) files[index] = extra;
    else files.push(extra);
  }
  return buildZip(files);
}
