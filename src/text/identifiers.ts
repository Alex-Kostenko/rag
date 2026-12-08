const TOKEN_RE = /[A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*/g;
const MIN_LENGTH = 3;
const UNIT_LIKE_RE = /^\d+(?:\.\d+)?(?:mm|cm|m|in|ft|kg|lb|lbs|psi|kpa|mpa|pa|w|kw|v|a|hz|db|s|h)$/i;
const DIMENSION_RE = /^\d+(?:\.\d+)?x\d+(?:\.\d+)?$/i;

export function normalizeIdentifier(token: string): string {
  return token.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const DASH = "[-\\u2010-\\u2015\\u2212\\u05BE]";
const HEBREW_WORD_CHAR = "\\u0590-\\u05FF";
// Logical order "א-5" (spacing tolerated) and the visual-order leftover "5 -א".
// Letters that are almost only grammatical prefixes (מ-4 "from 4", ל-5 "to 5") are not item ids.
const ITEM_LETTER = "[אבגדהוזחטינסעפצקרת]";
const ITEM_ID_RE = new RegExp(`(?<![${HEBREW_WORD_CHAR}])(${ITEM_LETTER})\\s*${DASH}\\s*(\\d{1,3})(?!\\d)`, "gu");
const REVERSED_ITEM_ID_RE = new RegExp(`(?<!\\d)(\\d{1,3})\\s*${DASH}\\s*(${ITEM_LETTER})(?![${HEBREW_WORD_CHAR}])`, "gu");

/** Hebrew position ids such as "א-5", always returned in logical order. */
export function extractItemIds(text: string): string[] {
  const logical = [...text.matchAll(ITEM_ID_RE)].map((m) => ({ at: m.index ?? 0, id: `${m[1]}-${Number(m[2])}` }));
  const reversed = [...text.matchAll(REVERSED_ITEM_ID_RE)].map((m) => ({ at: m.index ?? 0, id: `${m[2]}-${Number(m[1])}` }));
  return [...new Set([...logical, ...reversed].sort((a, b) => a.at - b.at).map((m) => m.id))];
}

/** Rewrites "א - 5" as "א-5" so keyword search sees a single token. */
export function normalizeItemIds(text: string): string {
  return text.replace(ITEM_ID_RE, (_m, letter: string, num: string) => `${letter}-${num}`);
}

export function itemIdToIdentifier(itemId: string): string {
  return itemId.replace(/-/g, "");
}

export function extractIdentifiers(text: string): string[] {
  const tokens = text.match(TOKEN_RE) ?? [];
  const itemIds = extractItemIds(text).map(itemIdToIdentifier);
  const ids = tokens
    .filter((t) => /[A-Za-z]/.test(t) && /\d/.test(t))
    .filter((t) => !UNIT_LIKE_RE.test(t) && !DIMENSION_RE.test(t))
    .map(normalizeIdentifier)
    .filter((t) => t.length >= MIN_LENGTH);
  return [...new Set([...ids, ...itemIds])];
}

export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NUMBER_RE = /\d+(?:[.,]\d+)?(?:\s+\d+\/\d+|\/\d+)?/g;

export function extractNumbers(text: string): string[] {
  const found = text.match(NUMBER_RE) ?? [];
  return [...new Set(found.map((n) => n.replace(/\s+/g, " ")))];
}

export function containsNumber(haystack: string, num: string): boolean {
  const escaped = num.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`(?<![\\d.,/])${escaped}(?![\\d]|[.,/]\\d|\\s\\d+/\\d)`).test(haystack);
}
