import { AutoModelForSequenceClassification, AutoTokenizer } from "@huggingface/transformers";
import type { StoredChunk } from "../index/store.js";
import { TOC_SECTION } from "../text/sections.js";

export interface Reranker {
  /** Relevance of each text to the query, 0..1, in input order. */
  rerank(query: string, texts: readonly string[]): Promise<number[]>;
}

export type Scored = { chunk: StoredChunk; score: number };

const TOC_PENALTY = 0.2;
const MAX_TOKENS = 512;
const RERANK_BATCH = 8;

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));
const byScore = (a: Scored, b: Scored): number => b.score - a.score || a.chunk.chunkId - b.chunk.chunkId;

export async function createReranker(model: string): Promise<Reranker> {
  const tokenizer = await AutoTokenizer.from_pretrained(model);
  const classifier = await AutoModelForSequenceClassification.from_pretrained(model, { dtype: "q8" });
  return {
    async rerank(query, texts) {
      const batches = Array.from({ length: Math.ceil(texts.length / RERANK_BATCH) }, (_, i) =>
        texts.slice(i * RERANK_BATCH, (i + 1) * RERANK_BATCH),
      );
      const scores: number[] = [];
      for (const batch of batches) {
        const inputs = tokenizer(batch.map(() => query), {
          text_pair: [...batch],
          padding: true,
          truncation: true,
          max_length: MAX_TOKENS,
        });
        const { logits } = await classifier(inputs);
        scores.push(...(logits.tolist() as number[][]).map((row) => sigmoid(row[0])));
      }
      return scores;
    },
  };
}

/** Table-of-contents chunks repeat every term of the report; they must not take evidence slots. */
export function demoteToc(items: readonly Scored[], tocSection = TOC_SECTION): Scored[] {
  return items.map((i) => (i.chunk.section === tocSection ? { ...i, score: i.score * TOC_PENALTY } : i)).sort(byScore);
}

export async function rerankCandidates(
  query: string,
  items: readonly Scored[],
  reranker: Reranker,
  keep: number,
): Promise<Scored[]> {
  const scores = await reranker.rerank(query, items.map((i) => `${i.chunk.label}\n${i.chunk.content}`));
  if (scores.length !== items.length) throw new Error(`Reranker returned ${scores.length} scores for ${items.length} candidates`);
  return items.map((i, n) => ({ ...i, score: scores[n] })).sort(byScore).slice(0, keep);
}

/** Parent-document retrieval where a page is as relevant as its best fragment (not the sum of them). */
export function promoteByBestScore(ranked: readonly Scored[], parents: readonly StoredChunk[]): Scored[] {
  const key = (c: StoredChunk): string => `${c.doc}\u0000${c.page}`;
  const byPage = new Map(parents.map((p) => [key(p), p]));
  const best = ranked.reduce<Map<number, Scored>>((acc, { chunk, score }) => {
    const target = chunk.kind === "page" ? chunk : (byPage.get(key(chunk)) ?? chunk);
    const prev = acc.get(target.chunkId);
    return acc.set(target.chunkId, { chunk: target, score: Math.max(prev?.score ?? 0, score) });
  }, new Map());
  return [...best.values()].sort(byScore);
}
