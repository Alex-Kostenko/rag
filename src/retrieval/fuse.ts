import { RRF_K } from "../config.js";
import type { ScoredChunk, StoredChunk } from "../index/store.js";
import type { Evidence } from "../types.js";

export interface RankedList {
  readonly name: string;
  readonly weight: number;
  readonly hits: readonly ScoredChunk[];
}

export function reciprocalRankFusion(lists: readonly RankedList[]): { chunk: StoredChunk; score: number }[] {
  const scores = lists.reduce<Map<number, { chunk: StoredChunk; score: number }>>((acc, list) => {
    list.hits.forEach((hit, rank) => {
      const prev = acc.get(hit.chunk.chunkId);
      const add = list.weight / (RRF_K + rank + 1);
      acc.set(hit.chunk.chunkId, { chunk: hit.chunk, score: (prev?.score ?? 0) + add });
    });
    return acc;
  }, new Map());
  return [...scores.values()].sort((a, b) => b.score - a.score || a.chunk.chunkId - b.chunk.chunkId);
}

type Fused = { chunk: StoredChunk; score: number };

/** Parent-document retrieval: a hit on any fragment of a page is answered with the whole page. */
export function promoteToPages(fused: readonly Fused[], parents: readonly StoredChunk[]): Fused[] {
  const pageKey = (c: StoredChunk): string => `${c.doc}\u0000${c.page}`;
  const byPage = new Map(parents.map((p) => [pageKey(p), p]));
  const merged = fused.reduce<Map<number, Fused>>((acc, { chunk, score }) => {
    const target = chunk.kind === "page" ? chunk : (byPage.get(pageKey(chunk)) ?? chunk);
    acc.set(target.chunkId, { chunk: target, score: (acc.get(target.chunkId)?.score ?? 0) + score });
    return acc;
  }, new Map());
  return [...merged.values()].sort((a, b) => b.score - a.score || a.chunk.chunkId - b.chunk.chunkId);
}

export function selectEvidence(
  fused: readonly { chunk: StoredChunk; score: number }[],
  topK: number,
  maxPerDoc: number,
  required: readonly StoredChunk[] = [],
  fullDocs: ReadonlySet<string> = new Set(),
): Evidence[] {
  const requiredIds = new Set(required.map((c) => c.chunkId));
  // Required chunks come on top of topK; a document sent in full needs no further fragments.
  const ranked = fused.filter((f) => !requiredIds.has(f.chunk.chunkId) && !fullDocs.has(f.chunk.doc));
  const searched = ranked.reduce<{ chunk: StoredChunk; score: number }[]>((acc, item) => {
    if (acc.length >= topK) return acc;
    const fromDoc = acc.filter((p) => p.chunk.doc === item.chunk.doc).length;
    return fromDoc >= maxPerDoc ? acc : [...acc, item];
  }, []);
  const scoreOf = new Map(fused.map((f) => [f.chunk.chunkId, f.score]));
  const picked = [...required.map((chunk) => ({ chunk, score: scoreOf.get(chunk.chunkId) ?? 0 })), ...searched];
  const ordered = [...picked].sort(
    (a, b) => a.chunk.doc.localeCompare(b.chunk.doc) || a.chunk.page - b.chunk.page || a.chunk.chunkId - b.chunk.chunkId,
  );
  return ordered.map((p, i) => {
    const { chunkId: _unused, ...chunk } = p.chunk;
    return { ...chunk, id: `E${i + 1}`, score: Math.round(p.score * 10000) / 10000 };
  });
}

export function missingIdentifiers(queryIds: readonly string[], present: ReadonlySet<string>): string[] {
  return queryIds.filter((id) => !present.has(id));
}
