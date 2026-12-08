/** Section headings ("4.1.3 גנרטור", "פרק 4 - ...") and table-of-contents pages. */
export const TOC_SECTION = "תוכן עניינים";

const MAX_HEADING_CHARS = 90;
const MIN_LEADER_LINES = 3;
const DOTTED_RE = /^\d{1,2}(?:\.\d{1,2}){1,4}\.?\s+(?=[֐-׿A-Z])/;
const CHAPTER_RE = /^(?:פ\s*רק|chapter)\s+\d{1,2}\b/i;
const LEADER_RE = /\.{5,}/;

export function numberedHeading(text: string): string | null {
  const line = text.trim();
  if (line.length === 0 || line.length > MAX_HEADING_CHARS || line.includes(" | ")) return null;
  return DOTTED_RE.test(line) || CHAPTER_RE.test(line) ? line : null;
}

/** A table of contents is made of dotted-leader lines ("title ..... 19"). */
export function isTocPage(text: string): boolean {
  return text.split("\n").filter((l) => LEADER_RE.test(l)).length >= MIN_LEADER_LINES;
}

export interface PageSections {
  /** Headings that start on this page, in reading order. */
  readonly headings: readonly string[];
  /** Section in force at the end of the page (what chunks without a nearer heading belong to). */
  readonly last: string;
  /** Section to hand to the next page; a table of contents never carries over. */
  readonly carry: string;
  readonly toc: boolean;
}

export function pageSections(lines: readonly string[], carried: string): PageSections {
  if (isTocPage(lines.join("\n"))) return { headings: [], last: TOC_SECTION, carry: carried, toc: true };
  const headings = lines.map(numberedHeading).filter((h): h is string => h !== null);
  const last = headings.at(-1) ?? carried;
  return { headings, last, carry: last, toc: false };
}

/** The section in force after `lines`, given the one in force before them. */
export function sectionAfter(lines: readonly string[], before: string): string {
  return lines.map(numberedHeading).findLast((h) => h !== null) ?? before;
}
