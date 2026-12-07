const TOKEN_RE = /[A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*/g;
const MIN_LENGTH = 3;
const UNIT_LIKE_RE = /^\d+(?:\.\d+)?(?:mm|cm|m|in|ft|kg|lb|lbs|psi|kpa|mpa|pa|w|kw|v|a|hz|db|s|h)$/i;
const DIMENSION_RE = /^\d+(?:\.\d+)?x\d+(?:\.\d+)?$/i;

export function normalizeIdentifier(token: string): string {
  return token.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function extractIdentifiers(text: string): string[] {
  const tokens = text.match(TOKEN_RE) ?? [];
  const ids = tokens
    .filter((t) => /[A-Za-z]/.test(t) && /\d/.test(t))
    .filter((t) => !UNIT_LIKE_RE.test(t) && !DIMENSION_RE.test(t))
    .map(normalizeIdentifier)
    .filter((t) => t.length >= MIN_LENGTH);
  return [...new Set(ids)];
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
