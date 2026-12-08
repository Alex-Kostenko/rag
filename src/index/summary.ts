import { lineText } from "../pdf/layout.js";
import type { Chunk, ExtractedDocument, ExtractedPage, TextLine } from "../types.js";

/** One product card of a schedule (window, door, metalwork sheet). */
export interface CardItem {
  readonly page: number;
  readonly id: string;
  readonly title: string;
  readonly quantity: number;
  readonly size: string;
  readonly location: string;
}

const HEADER_LINES = 8;
const MAX_PAGE_TITLE = 80;
const QUANTITY_RE = /(?:כמות)+[\s|]+(\d+)\s*יחידות/;
const ID_RE = /^([א-ת])\s*-\s*(\d{1,3})$/;
const NUMBER_LABEL_RE = /^מספר\s*:?$/;
const TYPE_LABEL = "טיפוס";

const xOf = (lines: readonly TextLine[], match: (cell: string) => boolean): number | null => {
  for (const l of lines) {
    const i = l.cells.findIndex(match);
    if (i >= 0) return l.starts?.[i] ?? null;
  }
  return null;
};

/** The title sits in the header column between the "מספר :" box and the "טיפוס" box. */
function cardTitle(header: readonly TextLine[]): string {
  const left = xOf(header, (c) => NUMBER_LABEL_RE.test(c));
  const right = xOf(header, (c) => c === TYPE_LABEL);
  if (left === null || right === null) return "";
  return header
    .flatMap((l) => l.cells.filter((cell, i) => {
      const x = l.starts?.[i] ?? -1;
      return x > left && x < right && !ID_RE.test(cell) && !/^[\d.]+[wh]?(?:\/[\d.]+h?)?$/.test(cell);
    }))
    .join(" ");
}

function field(page: ExtractedPage, label: string): string {
  const row = page.lines.find((l) => l.cells[0]?.startsWith(label));
  return row ? row.cells.slice(1).join(" ").trim() : "";
}

export function parseCard(page: ExtractedPage): CardItem | null {
  const quantity = QUANTITY_RE.exec(page.text);
  if (!quantity) return null;
  const header = page.lines.slice(0, HEADER_LINES);
  const id = header.flatMap((l) => l.cells).map((c) => ID_RE.exec(c.trim())).find((m) => m !== null);
  return {
    page: page.page,
    id: id ? `${id[1]}-${Number(id[2])}` : "",
    title: cardTitle(header),
    quantity: Number(quantity[1]),
    size: field(page, "פתח בניה"),
    location: field(page, "מיקום"),
  };
}

const itemLine = (c: CardItem): string =>
  [c.id || "(no id)", `page ${c.page}`, c.title, c.size && `size ${c.size}`, `qty ${c.quantity} יחידות`, c.location && `מיקום: ${c.location}`]
    .filter(Boolean)
    .join(" | ");

const pageLine = (page: ExtractedPage): string => {
  const first = page.lines.map(lineText).find((t) => t.trim().length > 0) ?? "(no text layer)";
  return `page ${page.page} | ${first.slice(0, MAX_PAGE_TITLE)}`;
};

/**
 * One compact register of the whole file: every page, and for schedules every item with its quantity,
 * so counting and "list all" questions see the complete document in a single evidence block.
 */
export function buildSummaryChunk(extracted: ExtractedDocument): Chunk {
  const cards = extracted.pages.map((page) => ({ page, card: parseCard(page) }));
  const items = cards.flatMap((c) => (c.card ? [c.card] : []));
  const others = cards.filter((c) => !c.card).map((c) => pageLine(c.page));
  const total = items.reduce((sum, i) => sum + i.quantity, 0);
  const content = [
    `File: ${extracted.doc} | Total pages: ${extracted.pageCount}`,
    ...(items.length > 0
      ? [
          `Items (${items.length}):`,
          ...items.map(itemLine),
          `Total units of all ${items.length} items: ${items.map((i) => i.quantity).join(" + ")} = ${total}`,
        ]
      : []),
    ...(others.length > 0 ? [items.length > 0 ? "Pages without a readable quantity:" : "Pages:", ...others] : []),
  ].join("\n");
  return {
    doc: extracted.doc,
    page: 0,
    kind: "document_summary",
    label: `Document summary: ${extracted.doc}`.slice(0, 200),
    section: "",
    content,
    method: "text-layer",
    // No identifiers: it lists every item, so it would compete with the item's own page in exact-match search.
    identifiers: [],
    textAgreement: null,
  };
}
