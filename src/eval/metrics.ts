import { z } from "zod";
import type { FinalAnswer, FinalStatus } from "../answer/schema.js";
import { canonical } from "../answer/verify.js";

export const GoldItemSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  expected_status: z.enum(["answered", "partial", "not_found", "conflict"]),
  expected_sources: z.array(z.object({ doc: z.string(), page: z.number().int().positive() })),
  must_include: z.array(z.string()),
  notes: z.string().optional(),
});

export const GoldSetSchema = z.array(GoldItemSchema).min(1);
export type GoldItem = z.infer<typeof GoldItemSchema>;

export interface ItemScore {
  readonly id: string;
  readonly expectedStatus: GoldItem["expected_status"];
  readonly actualStatus: FinalStatus;
  readonly statusCorrect: boolean;
  readonly sourceRecall: number | null;
  readonly sourcePrecision: number | null;
  readonly contentHit: number | null;
  readonly claimSupport: number | null;
}

const ABSTAIN: ReadonlySet<FinalStatus> = new Set(["not_found", "no_evidence"]);

function statusMatches(expected: GoldItem["expected_status"], actual: FinalStatus): boolean {
  if (expected === "not_found") return ABSTAIN.has(actual);
  return expected === actual;
}

function citedPages(answer: FinalAnswer): Set<string> {
  const cites = [
    ...answer.claims.filter((c) => c.supported).flatMap((c) => c.citations),
    ...answer.conflicts.flatMap((c) => c.positions.flatMap((p) => p.citations)),
    ...answer.checked,
  ];
  return new Set(cites.map((c) => `${c.doc}#${c.page}`));
}

function ratio(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 1000) / 1000;
}

export function scoreItem(gold: GoldItem, answer: FinalAnswer): ItemScore {
  const expected = new Set(gold.expected_sources.map((s) => `${s.doc}#${s.page}`));
  const cited = citedPages(answer);
  const hits = [...expected].filter((k) => cited.has(k)).length;
  const precise = [...cited].filter((k) => expected.has(k)).length;
  const text = canonical(answer.answer);
  const included = gold.must_include.filter((s) => text.includes(canonical(s))).length;
  return {
    id: gold.id,
    expectedStatus: gold.expected_status,
    actualStatus: answer.status,
    statusCorrect: statusMatches(gold.expected_status, answer.status),
    sourceRecall: ratio(hits, expected.size),
    sourcePrecision: expected.size === 0 ? null : ratio(precise, cited.size),
    contentHit: ratio(included, gold.must_include.length),
    claimSupport: ratio(answer.claims.filter((c) => c.supported).length, answer.claims.length),
  };
}

export interface Summary {
  readonly items: number;
  readonly statusAccuracy: number | null;
  readonly sourceRecall: number | null;
  readonly sourcePrecision: number | null;
  readonly contentHit: number | null;
  readonly claimSupport: number | null;
  readonly abstentionRecall: number | null;
  readonly falseAbstentionRate: number | null;
}

function mean(values: readonly (number | null)[]): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length === 0 ? null : Math.round((present.reduce((a, b) => a + b, 0) / present.length) * 1000) / 1000;
}

export function summarize(scores: readonly ItemScore[]): Summary {
  const unanswerable = scores.filter((s) => s.expectedStatus === "not_found");
  const answerable = scores.filter((s) => s.expectedStatus !== "not_found");
  return {
    items: scores.length,
    statusAccuracy: mean(scores.map((s) => (s.statusCorrect ? 1 : 0))),
    sourceRecall: mean(scores.map((s) => s.sourceRecall)),
    sourcePrecision: mean(scores.map((s) => s.sourcePrecision)),
    contentHit: mean(scores.map((s) => s.contentHit)),
    claimSupport: mean(scores.map((s) => s.claimSupport)),
    abstentionRecall: mean(unanswerable.map((s) => (ABSTAIN.has(s.actualStatus) ? 1 : 0))),
    falseAbstentionRate: mean(answerable.map((s) => (ABSTAIN.has(s.actualStatus) ? 1 : 0))),
  };
}
