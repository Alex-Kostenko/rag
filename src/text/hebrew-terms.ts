/**
 * Keyword-search terms for Hebrew questions. Hebrew glues prefixes onto words (ה, ב, ל, ו, ...), so
 * "הגנרטור" and "גנרטור" must match each other; stopwords are dropped so they do not match everything.
 */
const HEBREW_WORD_RE = /[א-ת]{2,}/g;
const MIN_STEM = 3;
const SINGLE_PREFIXES = ["ה", "ו", "ב", "כ", "ל", "מ", "ש"];
const DOUBLE_PREFIXES = ["וה", "וב", "ול", "ומ", "וכ", "וש", "שה", "מה", "כש", "לה", "בה", "כה"];
const STOPWORDS = new Set(
  "מהו מהי מה של את על עם או גם כי לגביו לגבי זה זו הוא היא אשר איזה כמה האם איפה מתי למה איך כל לא יש אין הם הן אל מן עד".split(" "),
);

export interface KeywordTerms {
  /** The question without Hebrew words, for the english-config search path. */
  readonly latin: string;
  readonly hebrew: readonly string[];
}

const isStopword = (word: string): boolean => STOPWORDS.has(word) || (word.startsWith("ו") && STOPWORDS.has(word.slice(1)));

function stemOf(word: string): string {
  const prefix = [...DOUBLE_PREFIXES, ...SINGLE_PREFIXES].find((p) => word.startsWith(p) && word.length - p.length >= MIN_STEM);
  return prefix ? word.slice(prefix.length) : word;
}

const inflections = (stem: string): string[] => [stem, ...SINGLE_PREFIXES, ...DOUBLE_PREFIXES].map((p, i) => (i === 0 ? stem : p + stem));

const FINAL_OF: Readonly<Record<string, string>> = { "כ": "ך", "מ": "ם", "נ": "ן", "פ": "ף", "צ": "ץ" };
const REGULAR_OF: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(FINAL_OF).map(([r, f]) => [f, r]));
const SUFFIX_RE = /(?:ים|ות|י)$/;

/** Singular, plural and construct forms: "מזגנים" -> "מזגן", "בולמי" -> "בולם". */
function numberForms(word: string): string[] {
  const cut = word.replace(SUFFIX_RE, "");
  if (cut === word || cut.length < MIN_STEM) {
    const open = word.slice(0, -1) + (REGULAR_OF[word.slice(-1)] ?? word.slice(-1));
    return [word, `${open}ים`, `${open}י`];
  }
  const last = cut.slice(-1);
  return [word, cut.slice(0, -1) + (FINAL_OF[last] ?? last), `${cut}ים`, `${cut}י`];
}

/** Words that reports and drawing labels use for the same thing. */
const SYNONYMS: readonly (readonly string[])[] = [
  ["זעזועים", "זעזוע", "רעידות", "רעידה"],
  ["מזגן", "מזגנים", "מעבה", "מעבים"],
];

/** One group per question word: every form (and synonym) that counts as that word. */
export function termGroups(question: string): string[][] {
  const words = (question.match(HEBREW_WORD_RE) ?? []).filter((w) => !isStopword(w));
  return words.map((w) => {
    // The word is kept next to its stem: a leading "מ" or "ב" may belong to the root.
    const forms = [...new Set([w, stemOf(w)].flatMap(numberForms))];
    const synonyms = SYNONYMS.filter((group) => group.some((s) => forms.includes(s))).flat();
    return [...new Set([...forms, ...synonyms])];
  });
}

export function keywordTerms(question: string): KeywordTerms {
  const hebrew = [...new Set(termGroups(question).flat().flatMap((form) => [form, ...inflections(form)]))];
  return { latin: question.replace(HEBREW_WORD_RE, " ").replace(/\s+/g, " ").trim(), hebrew };
}
