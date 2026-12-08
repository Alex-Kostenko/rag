import { stripContextHeader } from "../index/page-chunk.js";
import { containsNumber, extractNumbers, normalizeForMatch } from "../text/identifiers.js";
import type { Evidence } from "../types.js";
import type { Citation, DraftAnswer, FinalAnswer, FinalStatus, VerifiedClaim, VerifiedConflict } from "./schema.js";

const FRACTIONS: Readonly<Record<string, string>> = {
  "½": " 1/2", "¼": " 1/4", "¾": " 3/4", "⅛": " 1/8", "⅜": " 3/8", "⅝": " 5/8", "⅞": " 7/8",
};

export function canonical(text: string): string {
  const unescaped = text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const withFractions = unescaped.replace(/[½¼¾⅛-⅞]/g, (f) => FRACTIONS[f] ?? f);
  return normalizeForMatch(withFractions.replace(/(\d)-(\d+\/\d+)/g, "$1 $2"));
}

const MIN_QUOTE_LENGTH = 5;

export function quoteMatches(quote: string, content: string): boolean {
  const q = canonical(quote).replace(/^["']|["']$/g, "");
  return q.length >= MIN_QUOTE_LENGTH && canonical(content).includes(q);
}

export function numberPresent(num: string, content: string): boolean {
  return containsNumber(canonical(content), num);
}

const SUM_RE = /(\d+(?:\s*\+\s*\d+)+)\s*=\s*(\d+)/g;

/** Totals the claim computes itself: accepted only when the sum is right and every addend is in the evidence. */
export function verifiedSums(statement: string, content: string): Set<string> {
  const sums = [...statement.matchAll(SUM_RE)].filter(([, terms, total]) => {
    const addends = terms.split("+").map((t) => t.trim());
    return addends.every((a) => numberPresent(a, content)) && addends.reduce((s, a) => s + Number(a), 0) === Number(total);
  });
  return new Set(sums.map((m) => m[2]));
}

function citationFor(e: Evidence, quote: string | null): Citation {
  return {
    evidenceId: e.id,
    doc: e.doc,
    page: e.page,
    kind: e.kind,
    label: e.label,
    method: e.method,
    textAgreement: e.textAgreement,
    quote,
  };
}

function resolve(ids: readonly string[], byId: ReadonlyMap<string, Evidence>): Evidence[] {
  return [...new Set(ids)].map((id) => byId.get(id)).filter((e): e is Evidence => e !== undefined);
}

export function verifyClaim(
  claim: DraftAnswer["claims"][number],
  byId: ReadonlyMap<string, Evidence>,
): VerifiedClaim {
  const cited = resolve(claim.evidence_ids, byId);
  const unknownIds = claim.evidence_ids.filter((id) => !byId.has(id));
  const quoteResults = claim.quotes.map((quote) => ({ quote, source: cited.find((e) => quoteMatches(quote, stripContextHeader(e.content))) }));
  const citations = cited.map((e) =>
    citationFor(e, quoteResults.find((r) => r.source?.id === e.id)?.quote ?? null),
  );
  const citedText = cited.map((e) => stripContextHeader(e.content)).join("\n");
  const computed = verifiedSums(claim.statement, citedText);
  const missingNumbers = extractNumbers(claim.statement).filter((n) => !computed.has(n) && !numberPresent(n, citedText));
  const issues = [
    ...(cited.length === 0 ? ["cites no evidence that was retrieved"] : []),
    ...unknownIds.map((id) => `unknown evidence id ${id}`),
    ...(claim.quotes.length === 0 ? ["no supporting quote given"] : []),
    ...quoteResults.filter((r) => !r.source).map((r) => `quote not found in cited evidence: "${r.quote}"`),
    ...missingNumbers.map((n) => `value ${n} does not appear in cited evidence`),
  ];
  const allQuotesVerified = quoteResults.length > 0 && quoteResults.every((r) => r.source);
  const supported = cited.length > 0 && unknownIds.length === 0 && allQuotesVerified && missingNumbers.length === 0;
  return { statement: claim.statement, citations, supported, issues };
}

function verifyConflicts(draft: DraftAnswer, byId: ReadonlyMap<string, Evidence>): VerifiedConflict[] {
  return draft.conflicts.map((c) => ({
    topic: c.topic,
    positions: c.positions.map((p) => ({
      value: p.value,
      citations: resolve(p.evidence_ids, byId).map((e) => citationFor(e, null)),
    })),
  }));
}

function conflictIssues(draft: DraftAnswer, byId: ReadonlyMap<string, Evidence>): string[] {
  return draft.conflicts.flatMap((c) =>
    c.positions.flatMap((p) => {
      const cited = resolve(p.evidence_ids, byId);
      if (cited.length === 0) return [`Could not verify conflicting value "${p.value}" for ${c.topic}: no valid citation`];
      const text = cited.map((e) => stripContextHeader(e.content)).join("\n");
      const missing = extractNumbers(p.value).filter((n) => !numberPresent(n, text));
      return missing.length === 0
        ? []
        : [`Could not verify conflicting value "${p.value}" for ${c.topic}: ${missing.join(", ")} not in cited evidence`];
    }),
  );
}

function finalStatus(draft: DraftAnswer, claims: readonly VerifiedClaim[]): FinalStatus {
  const assertsFacts = draft.status === "answered" || draft.status === "partial";
  if (assertsFacts && claims.every((c) => !c.supported)) return "unverified";
  if (draft.status === "answered" && claims.some((c) => !c.supported)) return "partial";
  return draft.status;
}

export function verifyDraft(
  question: string,
  draft: DraftAnswer,
  evidence: readonly Evidence[],
  notes: readonly string[],
): FinalAnswer {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const claims = draft.claims.map((c) => verifyClaim(c, byId));
  const checked = resolve(draft.checked_evidence_ids, byId).map((e) => citationFor(e, null));
  const unsupportedGaps = claims
    .filter((c) => !c.supported)
    .map((c) => `Could not verify: "${c.statement}" (${c.issues.join("; ")})`);
  return {
    question,
    status: finalStatus(draft, claims),
    answer: draft.answer,
    claims,
    gaps: [...draft.gaps, ...unsupportedGaps, ...conflictIssues(draft, byId)],
    conflicts: verifyConflicts(draft, byId),
    checked,
    searchNotes: notes,
  };
}

export function noEvidenceAnswer(question: string, notes: readonly string[]): FinalAnswer {
  return {
    question,
    status: "no_evidence",
    answer: "No passage, table or figure in the indexed documents matched this question, so it cannot be answered from them.",
    claims: [],
    gaps: ["No evidence retrieved."],
    conflicts: [],
    checked: [],
    searchNotes: notes,
  };
}
