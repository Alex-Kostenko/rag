import { cliSettings, type Config } from "../config.js";
import type { Embedder } from "../index/embedder.js";
import type { ChunkStore } from "../index/store.js";
import { runClaude } from "../llm/cli.js";
import type { Reranker } from "../retrieval/rerank.js";
import { retrieve } from "../retrieval/retrieve.js";
import type { Evidence } from "../types.js";
import { buildUserMessage, searchNotes, SYSTEM_PROMPT } from "./prompt.js";
import { DraftAnswerSchema, type DraftAnswer, type FinalAnswer } from "./schema.js";
import { noEvidenceAnswer, verifyDraft } from "./verify.js";

export interface AskResult {
  readonly answer: FinalAnswer;
  readonly evidence: readonly Evidence[];
}

const MAX_QUESTION_LENGTH = 2000;

export function validateQuestion(question: string): string {
  const trimmed = question.trim();
  if (trimmed.length === 0) throw new Error("Question is empty");
  if (trimmed.length > MAX_QUESTION_LENGTH) throw new Error(`Question exceeds ${MAX_QUESTION_LENGTH} characters`);
  return trimmed;
}

export async function ask(
  rawQuestion: string,
  deps: { store: ChunkStore; embedder: Embedder; config: Config; reranker?: Reranker | null },
): Promise<AskResult> {
  const question = validateQuestion(rawQuestion);
  const corpus = await deps.store.listDocuments();
  if (corpus.length === 0) throw new Error("The index is empty. Run `npm run ingest` first.");
  const retrieval = await retrieve(question, deps);
  const notes = searchNotes(retrieval, corpus);
  if (retrieval.evidence.length === 0) {
    return { answer: noEvidenceAnswer(question, notes), evidence: [] };
  }
  const draft = await draftAnswer(question, retrieval.evidence, notes, deps.config);
  return { answer: verifyDraft(question, draft, retrieval.evidence, notes), evidence: retrieval.evidence };
}

function draftAnswer(
  question: string,
  evidence: readonly Evidence[],
  notes: readonly string[],
  config: Config,
): Promise<DraftAnswer> {
  return runClaude({
    settings: cliSettings(config),
    model: config.QA_MODEL,
    effort: config.QA_EFFORT,
    system: SYSTEM_PROMPT,
    prompt: buildUserMessage(question, evidence, notes),
    schema: DraftAnswerSchema,
  });
}
