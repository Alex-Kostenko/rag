/**
 * PDF text items arrive in visual (left-to-right) order. Hebrew lines must be read right to left,
 * while embedded numbers and Latin words ("RAL 9005", "50w/80h") stay left to right.
 */
export interface VisualItem {
  readonly str: string;
  readonly x: number;
  readonly width: number;
}

const RTL_CHAR_RE = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const RTL_LETTER_RE = /[֐-׿؀-ۿיִ-ﭏ]/g;
const LTR_LETTER_RE = /[A-Za-z]/g;
const LTR_STRONG_RE = /[A-Za-z0-9]/;
const SPACE_GAP = 0.5;

type Kind = "rtl" | "ltr" | "neutral";

interface Unit {
  readonly kind: Kind;
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
}

export function hasRtl(text: string): boolean {
  return RTL_CHAR_RE.test(text);
}

/** A line is right to left when Hebrew/Arabic letters outnumber Latin letters. */
export function isRtlLine(text: string): boolean {
  const rtl = text.match(RTL_LETTER_RE)?.length ?? 0;
  const ltr = text.match(LTR_LETTER_RE)?.length ?? 0;
  return rtl > ltr;
}

function kindOf(str: string): Kind {
  if (hasRtl(str)) return "rtl";
  return LTR_STRONG_RE.test(str) ? "ltr" : "neutral";
}

function toUnit(item: VisualItem, kind: Kind): Unit {
  return { kind, text: item.str.trim(), x0: item.x, x1: item.x + item.width };
}

function mergeLtr(prev: Unit, next: Unit): Unit {
  const joiner = next.x0 - prev.x1 > SPACE_GAP ? " " : "";
  return { kind: "ltr", text: `${prev.text}${joiner}${next.text}`, x0: prev.x0, x1: Math.max(prev.x1, next.x1) };
}

/** Collapses left-to-right runs (a neutral between two of them belongs to the run) into single units. */
function buildUnits(items: readonly VisualItem[]): Unit[] {
  return items.reduce<Unit[]>((acc, item) => {
    const kind = kindOf(item.str);
    const unit = toUnit(item, kind);
    const last = acc.at(-1);
    if (kind === "ltr" && last?.kind === "ltr") return [...acc.slice(0, -1), mergeLtr(last, unit)];
    const beforeLast = acc.at(-2);
    if (kind === "ltr" && last?.kind === "neutral" && beforeLast?.kind === "ltr") {
      return [...acc.slice(0, -2), mergeLtr(mergeLtr(beforeLast, last), unit)];
    }
    return [...acc, unit];
  }, []);
}

function joinLogical(units: readonly Unit[]): string {
  return units.reduce((text, unit, i) => {
    const previous = units[i - 1];
    if (!previous) return unit.text;
    const gap = previous.x0 - unit.x1;
    return `${text}${gap > SPACE_GAP ? " " : ""}${unit.text}`;
  }, "");
}

function joinLtr(items: readonly VisualItem[]): string {
  return items.reduce((text, item, i) => {
    const previous = items[i - 1];
    if (!previous) return item.str.trim();
    const gap = item.x - (previous.x + previous.width);
    return `${text}${gap > SPACE_GAP ? " " : ""}${item.str.trim()}`;
  }, "");
}

/** Joins items given in ascending x order into text in logical reading order. */
export function joinVisualItems(items: readonly VisualItem[]): string {
  if (!items.some((i) => hasRtl(i.str))) return joinLtr(items);
  return joinLogical([...buildUnits(items)].reverse());
}
