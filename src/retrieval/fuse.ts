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

export function selectEvidence(
  fused: readonly { chunk: StoredChunk; score: number }[],
  topK: number,
  maxPerDoc: number,
): Evidence[] {
  const picked = fused.reduce<{ chunk: StoredChunk; score: number }[]>((acc, item) => {
    if (acc.length >= topK) return acc;
    const fromDoc = acc.filter((p) => p.chunk.doc === item.chunk.doc).length;
    return fromDoc >= maxPerDoc ? acc : [...acc, item];
  }, []);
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
