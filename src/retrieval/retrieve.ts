import { SEARCH_POOL, type Config } from "../config.js";
import type { Embedder } from "../index/embedder.js";
import type { ChunkStore, StoredChunk } from "../index/store.js";
import { extractIdentifiers } from "../text/identifiers.js";
import { TOC_SECTION } from "../text/sections.js";
import type { RetrievalResult } from "../types.js";
import { aggregationContext, isAggregationQuery } from "./aggregate.js";
import { linkedPages } from "./bridge.js";
import { missingIdentifiers, promoteToPages, reciprocalRankFusion, selectEvidence } from "./fuse.js";
import { demoteToc, promoteByBestScore, rerankCandidates, type Reranker, type Scored } from "./rerank.js";

const VECTOR_WEIGHT = 1;
const KEYWORD_WEIGHT = 1;
const IDENTIFIER_WEIGHT = 3;

export interface RetrieveDeps {
  readonly store: ChunkStore;
  readonly embedder: Embedder;
  readonly config: Config;
  readonly reranker?: Reranker | null;
}

const pagesOf = (items: readonly Scored[]): { doc: string; page: number }[] => [
  ...new Map(
    items.filter((f) => f.chunk.kind !== "page").map((f) => [`${f.chunk.doc}\u0000${f.chunk.page}`, { doc: f.chunk.doc, page: f.chunk.page }]),
  ).values(),
];

/**
 * Hybrid search (vector + keyword + exact identifier, fused with RRF) -> table-of-contents demotion ->
 * the best CANDIDATES go to a cross-encoder -> hits are promoted to whole pages -> top TOP_K to the LLM.
 * Pages naming a product that the best hits recommend are added too (second hop).
 * Counting and "list all" questions also get the target document's summary and, if small enough, all its pages.
 */
export async function retrieve(question: string, deps: RetrieveDeps): Promise<RetrievalResult> {
  const queryIdentifiers = extractIdentifiers(question);
  const [vectorHits, keywordHits, identifierHits, present] = await Promise.all([
    deps.embedder.embedQuery(question).then((v) => deps.store.vectorSearch(v, SEARCH_POOL)),
    deps.store.keywordSearch(question, SEARCH_POOL),
    deps.store.identifierSearch(queryIdentifiers, SEARCH_POOL),
    deps.store.presentIdentifiers(queryIdentifiers),
  ]);
  const fused = demoteToc(
    reciprocalRankFusion([
      { name: "vector", weight: VECTOR_WEIGHT, hits: vectorHits },
      { name: "keyword", weight: KEYWORD_WEIGHT, hits: keywordHits },
      { name: "identifier", weight: IDENTIFIER_WEIGHT, hits: identifierHits },
    ]),
    TOC_SECTION,
  );
  const promoted = deps.reranker ? await rerankAndPromote(question, fused, deps) : await promoteFused(fused, deps.store);
  const aggregated = isAggregationQuery(question)
    ? await aggregationContext(question, promoted, deps.store, deps.config.AGG_MAX_DOC_CHARS)
    : [];
  const linked = await linkedPages(question, promoted, deps.store);
  const required = [...new Map([...aggregated, ...linked].map((c) => [c.chunkId, c])).values()];
  // A document sent in full needs no further fragments.
  const fullDocs = new Set(aggregated.filter((c) => c.kind === "page").map((c) => c.doc));
  return {
    evidence: selectEvidence(promoted, deps.config.TOP_K, deps.config.MAX_PER_DOC, required, fullDocs),
    queryIdentifiers,
    missingIdentifiers: missingIdentifiers(queryIdentifiers, present),
  };
}

async function promoteFused(fused: readonly Scored[], store: ChunkStore): Promise<Scored[]> {
  const parents: StoredChunk[] = await store.pageChunks(pagesOf(fused));
  return promoteToPages(fused, parents);
}

async function rerankAndPromote(question: string, fused: readonly Scored[], deps: RetrieveDeps): Promise<Scored[]> {
  const candidates = fused.slice(0, deps.config.CANDIDATES);
  const reranked = demoteToc(await rerankCandidates(question, candidates, deps.reranker as Reranker, candidates.length), TOC_SECTION);
  return promoteByBestScore(reranked, await deps.store.pageChunks(pagesOf(reranked)));
}
