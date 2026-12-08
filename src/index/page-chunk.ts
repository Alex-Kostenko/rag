import { PAGE_CHUNK_MAX_CHARS } from "../config.js";
import { extractIdentifiers, extractItemIds } from "../text/identifiers.js";
import type { Chunk, ExtractedPage } from "../types.js";

const HEADER_RE = /^File: [^\n]* \| Page: \d+(?: \| Item: [^\n]+)?\n/;

/** "File: x.pdf | Page: 5 | Item: א-5": ties every chunk to its document, page and product card. */
export function contextHeader(doc: string, page: number, item: string | null): string {
  return `File: ${doc} | Page: ${page}${item ? ` | Item: ${item}` : ""}`;
}

export function stripContextHeader(content: string): string {
  return content.replace(HEADER_RE, "");
}

/** The card's own id is the first position id on the page (the title block comes first). */
export function pageItemId(pageText: string): string | null {
  return extractItemIds(pageText)[0] ?? null;
}

export function withContextHeader(chunk: Chunk, item: string | null): Chunk {
  const itemIdentifiers = item ? extractIdentifiers(item) : [];
  return {
    ...chunk,
    content: `${contextHeader(chunk.doc, chunk.page, item)}\n${chunk.content}`,
    identifiers: [...new Set([...chunk.identifiers, ...itemIdentifiers])],
  };
}

/**
 * One chunk for the whole page (the parent document of its fragments). Vision-extracted tables and
 * figures are appended so promoting a fragment to its page never loses them.
 */
export function buildPageChunk(doc: string, page: ExtractedPage, fragments: readonly Chunk[]): Chunk | null {
  const visionParts = fragments.filter((c) => c.method === "vision").map((c) => c.content);
  const body = [page.text, ...visionParts].filter((t) => t.length > 0).join("\n\n");
  if (body.length === 0 || body.length > PAGE_CHUNK_MAX_CHARS) return null;
  const item = pageItemId(page.text);
  return {
    doc,
    page: page.page,
    kind: "page",
    label: item ? `Page ${page.page} (${item})` : `Page ${page.page}`,
    content: `${contextHeader(doc, page.page, item)}\n${body}`,
    method: visionParts.length > 0 ? "vision" : "text-layer",
    identifiers: extractIdentifiers(`${item ?? ""} ${body}`),
    textAgreement: null,
  };
}
