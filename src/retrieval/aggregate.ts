import type { ChunkStore, StoredChunk } from "../index/store.js";
import type { Scored } from "./rerank.js";

/** Questions that need the whole document: totals, counts, "list all". */
const AGGREGATION_RE =
  /סך\s+(?:כל|הכל)|בסך\s+הכל|סה["״']{1,2}כ|כמה\s+(?:יחידות|פריטים)|(?:את\s+)?כל\s+ה(?:פריטים|חלונות|דלתות|יחידות)|רשימ(?:ה|ת)\s+(?:של\s+)?כל|всього|скільки\s+всього|перелічи\s+вс[іе]|порахуй\s+вс[іе]|how many|in total|total number|list (?:all|every)/i;

/** A plural item noun ("the windows", "in the doors") asks about the whole set, not one card, so every page is needed. */
const PLURAL_SET_RE = /(?:^|[\s"'(])[בלמו]?ה?(?:חלונות|דלתות)(?=[\s"'?.,;:)]|$)/;

export const isAggregationQuery = (question: string): boolean => AGGREGATION_RE.test(question) || PLURAL_SET_RE.test(question);

/** File-name words that say nothing about which document is meant. */
const GENERIC_WORDS = new Set(["רשימת", "רשימה", "כל", "הפריטים", "פריטים", "פרטים", "חוות", "דעת"]);
const PREFIXES = ["", "ה", "ב", "ל", "מ", "ו", "וה", "וב", "ול", "מה", "של", "שה", "בה", "לה"];
const WORD_RE = /[א-תa-z]{2,}/gi;
const MAX_TARGET_DOCS = 2;

const words = (text: string): string[] => text.toLowerCase().match(WORD_RE) ?? [];

/** Documents whose file name shares the most distinctive words with the question; none when ambiguous. */
export function matchDocuments(question: string, docs: readonly string[]): string[] {
  const asked = new Set(words(question));
  const scored = docs.map((doc) => ({
    doc,
    score: words(doc.replace(/\.pdf$/i, "")).filter((w) => !GENERIC_WORDS.has(w) && PREFIXES.some((p) => asked.has(p + w))).length,
  }));
  const best = Math.max(0, ...scored.map((s) => s.score));
  const matched = best === 0 ? [] : scored.filter((s) => s.score === best).map((s) => s.doc);
  return matched.length > MAX_TARGET_DOCS ? [] : matched;
}

/**
 * Chunks that must reach the LLM for an aggregation question, regardless of TOP_K and MAX_PER_DOC:
 * the summary of each target document, plus all its pages when they fit in `maxChars`.
 * A question that names no document gets only the summary of the best-ranked one.
 */
export async function aggregationContext(
  question: string,
  ranked: readonly Scored[],
  store: ChunkStore,
  maxChars: number,
): Promise<StoredChunk[]> {
  const named = matchDocuments(question, await store.listDocuments());
  const targets = named.length > 0 ? named : ranked.slice(0, 1).map((r) => r.chunk.doc);
  const summaries = await store.documentSummaries(targets);
  if (named.length === 0) return summaries;
  const { complete, pages } = await store.documentPages(named);
  const size = pages.reduce((sum, p) => sum + p.content.length, 0);
  return complete && size <= maxChars ? [...summaries, ...pages] : summaries;
}
