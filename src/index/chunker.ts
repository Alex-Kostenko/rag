import { PASSAGE_MAX_CHARS, TABLE_ROWS_PER_CHUNK } from "../config.js";
import {
  alignToHeader,
  bodyFontSize,
  isCaption,
  isHeading,
  lineText,
  splitBlocks,
  type LineBlock,
} from "../pdf/layout.js";
import { numberedHeading, pageSections, sectionAfter, TOC_SECTION } from "../text/sections.js";
import { buildPageChunk, pageItemId, withContextHeader } from "./page-chunk.js";
import { containsNumber, extractIdentifiers, extractNumbers, normalizeForMatch } from "../text/identifiers.js";
import type { Chunk, ExtractedPage, PageEnrichment, TextLine } from "../types.js";

interface ChunkInput {
  readonly doc: string;
  readonly page: ExtractedPage;
  readonly enrichment: PageEnrichment | null;
  /** Section in force at the end of the previous page. */
  readonly carriedSection?: string;
}

export function chunkPage({ doc, page, enrichment, carriedSection = "" }: ChunkInput): Chunk[] {
  const blocks = splitBlocks(page.lines);
  const body = bodyFontSize(page.lines);
  const sections = pageSections(page.lines.map(lineText), carriedSection);
  const starts = blocks.reduce<string[]>((acc, b, i) => [...acc, sectionAfter(b.lines.map(lineText), acc[i])], [carriedSection]);
  const visionTableText = (enrichment?.tables ?? []).map((t) => [...t.columns, ...t.rows.flat()].join(" ")).join("\n");
  const textChunks = blocks.flatMap((block, i) => {
    const context = nearestContext(blocks, i, body);
    if (block.kind === "table") {
      const coveredByVision = isCovered(block.lines.map(lineText).join(" "), visionTableText);
      return coveredByVision ? [] : tableBlockChunks(doc, page.page, block.lines, context, starts[i]);
    }
    return passageChunks(doc, page.page, block.lines, body, context, starts[i]);
  });
  const visionChunks = enrichment ? enrichmentChunks(doc, page, enrichment, sections.last) : [];
  const fragments = [...textChunks, ...visionChunks].map((c) => (sections.toc ? { ...c, section: TOC_SECTION } : c));
  const item = pageItemId(page.text);
  const pageSection = sections.toc ? TOC_SECTION : sections.headings.length > 0 ? sections.headings.join(" ; ") : sections.last;
  const pageChunk = buildPageChunk(doc, page, fragments, pageSection);
  return [...(pageChunk ? [pageChunk] : []), ...fragments.map((c) => withContextHeader(c, item))];
}

const COVERAGE_THRESHOLD = 0.8;

function isCovered(tableText: string, visionText: string): boolean {
  if (visionText.length === 0) return false;
  const agreement = numberAgreement(tableText, normalizeForMatch(visionText));
  return agreement !== null && agreement >= COVERAGE_THRESHOLD;
}

function nearestContext(blocks: readonly LineBlock[], index: number, body: number): string {
  const previous = blocks.slice(0, index).flatMap((b) => b.lines).reverse();
  const hit = previous.find((l) => isCaption(lineText(l)) || isHeading(l, body) || numberedHeading(lineText(l)) !== null);
  return hit ? lineText(hit) : "";
}

function passageChunks(
  doc: string,
  page: number,
  lines: readonly TextLine[],
  body: number,
  context: string,
  section: string,
): Chunk[] {
  const groups = lines.reduce<{ label: string; text: string; section: string }[]>((acc, line) => {
    const text = lineText(line);
    const last = acc.at(-1);
    const heading = numberedHeading(text);
    const startsSection = heading !== null || isHeading(line, body) || isCaption(text);
    if (!last || startsSection || last.text.length + text.length > PASSAGE_MAX_CHARS) {
      const label = startsSection ? text : (last?.label ?? context);
      return [...acc, { label, text, section: heading ?? last?.section ?? section }];
    }
    return [...acc.slice(0, -1), { ...last, text: `${last.text}\n${text}` }];
  }, []);
  return groups.map((g) => makeChunk(doc, page, "passage", g.label || `Page ${page}`, g.text, "text-layer", g.section));
}

function tableBlockChunks(
  doc: string,
  page: number,
  lines: readonly TextLine[],
  caption: string,
  section: string,
): Chunk[] {
  const [headerLine, ...rowLines] = lines;
  const rows = rowLines.map((l) => alignToHeader(headerLine, l));
  const label = caption || `Table on page ${page}`;
  return tableChunks(doc, page, label, headerLine.cells, rows, "", "text-layer", null, section);
}

function tableChunks(
  doc: string,
  page: number,
  label: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  notes: string,
  method: Chunk["method"],
  agreement: number | null,
  section: string,
): Chunk[] {
  const batches = Array.from({ length: Math.max(1, Math.ceil(rows.length / TABLE_ROWS_PER_CHUNK)) }, (_, i) =>
    rows.slice(i * TABLE_ROWS_PER_CHUNK, (i + 1) * TABLE_ROWS_PER_CHUNK),
  );
  return batches.map((batch) => {
    const body = [
      label,
      `Columns: ${columns.join(" | ")}`,
      ...batch.map((r) => `Row: ${r.join(" | ")}`),
      notes ? `Notes: ${notes}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    return { ...makeChunk(doc, page, "table", label, body, method, section), textAgreement: agreement };
  });
}

function enrichmentChunks(doc: string, page: ExtractedPage, e: PageEnrichment, section: string): Chunk[] {
  const pageText = normalizeForMatch(page.text);
  const tables = e.tables.flatMap((t) => {
    const flat = [t.label, ...t.columns, ...t.rows.flat(), t.notes].join(" ");
    const agreement = numberAgreement(flat, pageText);
    return tableChunks(doc, page.page, t.label, t.columns, t.rows, t.notes, "vision", agreement, section);
  });
  const figures = e.figures.map((f) => {
    const body = [
      `${f.label} (${f.kind})`,
      f.description,
      ...f.callouts.map((c) => `Callout: ${c}`),
    ].join("\n");
    const chunk = makeChunk(doc, page.page, "figure", f.label, body, "vision", section);
    return { ...chunk, textAgreement: numberAgreement(body, pageText) };
  });
  return [...tables, ...figures];
}

export function numberAgreement(content: string, normalizedPageText: string): number | null {
  const numbers = extractNumbers(content);
  if (numbers.length === 0 || normalizedPageText.length === 0) return null;
  const found = numbers.filter((n) => containsNumber(normalizedPageText, n));
  return Math.round((found.length / numbers.length) * 100) / 100;
}

function makeChunk(
  doc: string,
  page: number,
  kind: Chunk["kind"],
  label: string,
  content: string,
  method: Chunk["method"] = "text-layer",
  section = "",
): Chunk {
  return {
    doc,
    page,
    kind,
    label: label.slice(0, 200),
    section,
    content,
    method,
    identifiers: extractIdentifiers(content),
    textAgreement: null,
  };
}
