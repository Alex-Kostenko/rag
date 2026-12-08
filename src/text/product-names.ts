/**
 * Latin brand and model names written inside Hebrew text ("בולמי Super W.pads של מייסון"). Documents
 * spell them differently, so each gets a key without case, spaces, dots, dashes, quotes or plural "s".
 */
const HEBREW_RE = /[א-ת]/;
const PHRASE_RE = /[A-Za-z]+(?:[ ."'״\-]{1,3}[A-Za-z]+){1,3}/g;
const MIN_KEY_LENGTH = 7;

export function productKeys(text: string): string[] {
  const keys = text
    .split("\n")
    .filter((line) => HEBREW_RE.test(line))
    .flatMap((line) => line.match(PHRASE_RE) ?? [])
    .map((phrase) => phrase.toLowerCase().replace(/[^a-z]/g, "").replace(/s$/, ""))
    .filter((key) => key.length >= MIN_KEY_LENGTH);
  return [...new Set(keys)];
}
