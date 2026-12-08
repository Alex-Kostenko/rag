import { SEARCH_POOL, type Config } from "../config.js";
import type { Embedder } from "../index/embedder.js";
import type { ChunkStore } from "../index/store.js";
import { extractIdentifiers } from "../text/identifiers.js";
import type { RetrievalResult } from "../types.js";
import { missingIdentifiers, promoteToPages, reciprocalRankFusion, selectEvidence } from "./fuse.js";

const VECTOR_WEIGHT = 1;
const KEYWORD_WEIGHT = 1;
const IDENTIFIER_WEIGHT = 3;

export async function retrieve(
  question: string,
  deps: { store: ChunkStore; embedder: Embedder; config: Config },
): Promise<RetrievalResult> {
  const queryIdentifiers = extractIdentifiers(question);
  const [vectorHits, keywordHits, identifierHits, present] = await Promise.all([
    deps.embedder.embedQuery(question).then((v) => deps.store.vectorSearch(v, SEARCH_POOL)),
    deps.store.keywordSearch(question, SEARCH_POOL),
    deps.store.identifierSearch(queryIdentifiers, SEARCH_POOL),
    deps.store.presentIdentifiers(queryIdentifiers),
  ]);
  const fused = reciprocalRankFusion([
    { name: "vector", weight: VECTOR_WEIGHT, hits: vectorHits },
    { name: "keyword", weight: KEYWORD_WEIGHT, hits: keywordHits },
    { name: "identifier", weight: IDENTIFIER_WEIGHT, hits: identifierHits },
  ]);
  const pages = [...new Map(fused.filter((f) => f.chunk.kind !== "page").map((f) => [`${f.chunk.doc}\u0000${f.chunk.page}`, { doc: f.chunk.doc, page: f.chunk.page }])).values()];
  const promoted = promoteToPages(fused, await deps.store.pageChunks(pages));
  return {
    evidence: selectEvidence(promoted, deps.config.TOP_K, deps.config.MAX_PER_DOC),
    queryIdentifiers,
    missingIdentifiers: missingIdentifiers(queryIdentifiers, present),
  };
}
