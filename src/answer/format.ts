import type { Citation, FinalAnswer } from "./schema.js";

const STATUS_TEXT: Readonly<Record<FinalAnswer["status"], string>> = {
  answered: "Answered",
  partial: "Partially answered",
  not_found: "Not found in the documents",
  conflict: "Sources disagree",
  unverified: "Unverified (citations did not check out)",
  no_evidence: "No relevant evidence found",
};

export function formatCitation(c: Citation): string {
  const method =
    c.method === "vision"
      ? ` (read from page image${c.textAgreement === null ? "" : `, ${Math.round(c.textAgreement * 100)}% of numbers match text layer`})`
      : "";
  const quote = c.quote ? `: "${c.quote}"` : "";
  const where = c.kind === "document_summary" ? "all pages" : `p. ${c.page}`;
  return `[${c.evidenceId}] ${c.doc}, ${where}, ${c.kind} "${c.label}"${method}${quote}`;
}

function uniqueCitations(answer: FinalAnswer): Citation[] {
  const all = [
    ...answer.claims.flatMap((c) => c.citations),
    ...answer.conflicts.flatMap((c) => c.positions.flatMap((p) => p.citations)),
  ];
  const best = all.reduce<Map<string, Citation>>((acc, c) => {
    const prev = acc.get(c.evidenceId);
    return !prev || (!prev.quote && c.quote) ? new Map(acc).set(c.evidenceId, c) : acc;
  }, new Map());
  return [...best.values()].sort((a, b) => Number(a.evidenceId.slice(1)) - Number(b.evidenceId.slice(1)));
}

export function formatAnswer(answer: FinalAnswer): string {
  const sources = uniqueCitations(answer);
  const conflictLines = answer.conflicts.flatMap((c) => [
    `- ${c.topic}`,
    ...c.positions.map((p) => `  - ${p.value} (${p.citations.map((x) => `${x.doc} p. ${x.page}`).join("; ") || "no valid citation"})`),
  ]);
  const claimLines = answer.claims.map(
    (c) => `- [${c.supported ? "verified" : "NOT VERIFIED"}] ${c.statement}${c.issues.length ? ` (${c.issues.join("; ")})` : ""}`,
  );
  const sections: [string, string[]][] = [
    ["Sources", sources.map((c) => `- ${formatCitation(c)}`)],
    ["Claim check", claimLines],
    ["Conflicting values", conflictLines],
    ["Missing or unclear", answer.gaps.map((g) => `- ${g}`)],
    ["Entries checked", answer.checked.map((c) => `- ${formatCitation(c)}`)],
    ["Search notes", answer.searchNotes.map((n) => `- ${n}`)],
  ];
  return [
    `Q: ${answer.question}`,
    `Status: ${STATUS_TEXT[answer.status]}`,
    "",
    answer.answer,
    ...sections.filter(([, lines]) => lines.length > 0).flatMap(([title, lines]) => ["", `${title}:`, ...lines]),
  ].join("\n");
}
