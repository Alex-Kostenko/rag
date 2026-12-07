import type { TextLine } from "../types.js";

export interface PositionedItem {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const LINE_TOLERANCE_RATIO = 0.5;
const CELL_GAP_RATIO = 1.5;
const MIN_TABLE_CELLS = 3;
const MIN_TABLE_LINES = 3;
const MIN_CONTINUATION_CELLS = 2;

export function groupIntoLines(items: readonly PositionedItem[]): TextLine[] {
  const visible = items.filter((i) => i.str.trim().length > 0);
  const sorted = [...visible].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = sorted.reduce<PositionedItem[][]>((acc, item) => {
    const last = acc.at(-1);
    const tolerance = Math.max(item.height, 1) * LINE_TOLERANCE_RATIO;
    if (last && Math.abs(last[0].y - item.y) <= tolerance) {
      return [...acc.slice(0, -1), [...last, item]];
    }
    return [...acc, [item]];
  }, []);
  return rows.map(toLine);
}

interface CellAcc {
  readonly cells: readonly { text: string; start: number }[];
  readonly prevEnd: number | null;
}

function toLine(row: readonly PositionedItem[]): TextLine {
  const ordered = [...row].sort((a, b) => a.x - b.x);
  const fontSize = Math.max(...ordered.map((i) => i.height));
  const { cells } = ordered.reduce<CellAcc>(
    (acc, item) => {
      const gap = acc.prevEnd === null ? 0 : item.x - acc.prevEnd;
      const isNewCell = acc.prevEnd !== null && gap > Math.max(item.height, 1) * CELL_GAP_RATIO;
      const last = acc.cells.at(-1);
      if (!last || isNewCell) {
        return { cells: [...acc.cells, { text: item.str.trim(), start: item.x }], prevEnd: item.x + item.width };
      }
      const joiner = gap > 0.5 ? " " : "";
      const merged = { ...last, text: `${last.text}${joiner}${item.str.trim()}` };
      return { cells: [...acc.cells.slice(0, -1), merged], prevEnd: item.x + item.width };
    },
    { cells: [], prevEnd: null },
  );
  const kept = cells.map((c) => ({ ...c, text: collapseSpaces(c.text) })).filter((c) => c.text.length > 0);
  return { y: ordered[0].y, cells: kept.map((c) => c.text), starts: kept.map((c) => c.start), fontSize };
}

export function alignToHeader(header: TextLine, row: TextLine): string[] {
  const headerStarts = header.starts;
  const rowStarts = row.starts;
  if (!headerStarts || !rowStarts || row.cells.length === header.cells.length) return [...row.cells];
  return row.cells.reduce<string[]>(
    (acc, cell, i) => {
      const column = nearestIndex(headerStarts, rowStarts[i]);
      return acc.map((v, c) => (c === column ? (v ? `${v} ${cell}` : cell) : v));
    },
    header.cells.map(() => ""),
  );
}

function nearestIndex(positions: readonly number[], x: number): number {
  return positions.reduce((best, p, i) => (Math.abs(p - x) < Math.abs(positions[best] - x) ? i : best), 0);
}

export function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function lineText(line: TextLine): string {
  return line.cells.join(line.cells.length > 1 ? " | " : "");
}

export interface LineBlock {
  readonly kind: "text" | "table";
  readonly lines: readonly TextLine[];
}

export function splitBlocks(lines: readonly TextLine[]): LineBlock[] {
  const runs = lines.reduce<{ kind: "text" | "table"; lines: TextLine[] }[]>((acc, line) => {
    const last = acc.at(-1);
    const continuesTable = last?.kind === "table" && line.cells.length >= MIN_CONTINUATION_CELLS;
    const kind = line.cells.length >= MIN_TABLE_CELLS || continuesTable ? "table" : "text";
    if (last && last.kind === kind) {
      return [...acc.slice(0, -1), { kind, lines: [...last.lines, line] }];
    }
    return [...acc, { kind, lines: [line] }];
  }, []);
  const normalized = runs.map((r) =>
    r.kind === "table" && r.lines.length < MIN_TABLE_LINES ? { ...r, kind: "text" as const } : r,
  );
  return normalized.reduce<LineBlock[]>((acc, block) => {
    const last = acc.at(-1);
    if (last && last.kind === "text" && block.kind === "text") {
      return [...acc.slice(0, -1), { kind: "text", lines: [...last.lines, ...block.lines] }];
    }
    return [...acc, block];
  }, []);
}

const CAPTION_RE = /^(?:(?:table|figure|diagram|chart|exhibit|schedule|detail|section)\b|fig\.)/i;

export function isCaption(text: string): boolean {
  return CAPTION_RE.test(text.trim());
}

export function isHeading(line: TextLine, bodyFontSize: number): boolean {
  const text = lineText(line);
  return text.length > 0 && text.length <= 90 && line.fontSize >= bodyFontSize * 1.15;
}

export function bodyFontSize(lines: readonly TextLine[]): number {
  const sizes = lines.map((l) => Math.round(l.fontSize * 2) / 2);
  const counts = sizes.reduce<Map<number, number>>(
    (acc, s) => new Map(acc).set(s, (acc.get(s) ?? 0) + 1),
    new Map(),
  );
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return ranked[0]?.[0] ?? 10;
}
