/**
 * Conversion du HTML simple produit par l'extraction DOCX en blocs de texte ordonnés.
 *
 * Seule la structure est lue (titres, paragraphes, listes, tableaux). Les attributs sont
 * ignorés : aucun lien n'est suivi, aucune image n'est chargée, aucun script n'est interprété.
 */

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list_item"; text: string }
  | { kind: "table"; text: string };

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const code =
        entity[1] === "x" || entity[1] === "X"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return NAMED_ENTITIES[entity] ?? match;
  });
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

type ListContext = { ordered: boolean; counter: number };

export function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const tokens = html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)[^>]*>|([^<]+)/g);

  const lists: ListContext[] = [];
  let buffer = "";
  let headingLevel = 0;
  let inListItem = false;
  let listPrefix = "";
  // Tableaux : pile pour aplatir d'éventuels tableaux imbriqués.
  const tables: { rows: string[][]; row: string[] | null; cell: string | null }[] = [];

  const currentTable = () => tables[tables.length - 1];

  const flushParagraph = () => {
    const text = collapse(buffer);
    buffer = "";
    if (text) blocks.push({ kind: "paragraph", text });
  };
  const flushListItem = () => {
    const text = collapse(buffer);
    buffer = "";
    if (text) blocks.push({ kind: "list_item", text: `${listPrefix}${text}` });
  };

  for (const token of tokens) {
    const [, closing, rawTag, text] = token;
    if (text !== undefined) {
      const decoded = decodeEntities(text);
      const table = currentTable();
      if (table && table.cell !== null) table.cell += decoded;
      else buffer += decoded;
      continue;
    }
    const tag = (rawTag ?? "").toLowerCase();
    const isClosing = closing === "/";
    const table = currentTable();

    if (tag === "table") {
      if (!isClosing) {
        if (!table) {
          if (inListItem) flushListItem();
          else flushParagraph();
        }
        tables.push({ rows: [], row: null, cell: null });
      } else if (table) {
        tables.pop();
        const rendered = table.rows
          .map((row) => row.map(collapse).join(" | "))
          .filter((row) => row.replace(/[|\s]/g, "") !== "")
          .join("\n");
        const parent = currentTable();
        if (parent && parent.cell !== null) parent.cell += ` ${rendered.replace(/\n/g, " ; ")} `;
        else if (rendered) blocks.push({ kind: "table", text: rendered });
      }
      continue;
    }

    if (table) {
      if (tag === "tr") {
        if (!isClosing) table.row = [];
        else if (table.row) {
          table.rows.push(table.row);
          table.row = null;
        }
      } else if (tag === "td" || tag === "th") {
        if (!isClosing) table.cell = "";
        else if (table.cell !== null) {
          (table.row ??= []).push(table.cell);
          table.cell = null;
        }
      } else if ((tag === "p" || tag === "br" || tag === "li") && table.cell !== null) {
        table.cell += " ";
      }
      continue;
    }

    if (/^h[1-6]$/.test(tag)) {
      if (!isClosing) {
        flushParagraph();
        headingLevel = Number(tag[1]);
      } else {
        const heading = collapse(buffer);
        buffer = "";
        if (heading) blocks.push({ kind: "heading", level: headingLevel || 1, text: heading });
        headingLevel = 0;
      }
    } else if (tag === "ul" || tag === "ol") {
      if (!isClosing) {
        // Une liste imbriquée clôt le texte de l'élément parent.
        if (inListItem) flushListItem();
        else flushParagraph();
        lists.push({ ordered: tag === "ol", counter: 0 });
      } else {
        if (inListItem) flushListItem();
        lists.pop();
        inListItem = false;
      }
    } else if (tag === "li") {
      if (!isClosing) {
        if (inListItem) flushListItem();
        const list = lists[lists.length - 1];
        const indent = "  ".repeat(Math.max(0, lists.length - 1));
        if (list) list.counter++;
        listPrefix = `${indent}${list?.ordered ? `${list.counter}. ` : "- "}`;
        inListItem = true;
      } else {
        if (inListItem) flushListItem();
        inListItem = false;
      }
    } else if (tag === "p") {
      if (inListItem) {
        if (!isClosing) buffer += " ";
      } else if (isClosing) flushParagraph();
      else flushParagraph();
    } else if (tag === "br") {
      buffer += " ";
    }
    // Toute autre balise (mise en forme, liens, images) : ignorée, son texte est conservé.
  }

  if (inListItem) flushListItem();
  else flushParagraph();
  return blocks;
}
