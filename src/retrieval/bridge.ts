import type { ChunkStore, StoredChunk } from "../index/store.js";
import { stripContextHeader } from "../index/page-chunk.js";
import { termGroups } from "../text/hebrew-terms.js";
import { productKeys } from "../text/product-names.js";
import type { Scored } from "./rerank.js";

/** Only the best hits may name a product worth following. */
const SOURCE_HITS = 3;
/** A phrase on more pages than this is boilerplate ("Shop Drawings"), not a product. */
const MAX_PAGES_PER_NAME = 8;
const MAX_LINKED_PAGES = 3;

const relevance = (chunk: StoredChunk, groups: readonly (readonly string[])[]): number =>
  groups.filter((forms) => forms.some((form) => chunk.content.includes(form))).length;

/**
 * Second search hop: a report recommends a product by name and a drawing elsewhere specifies it, in
 * words the question never uses. Returns other pages naming the products found in the best hits,
 * those sharing the most question words first.
 */
export async function linkedPages(question: string, ranked: readonly Scored[], store: ChunkStore): Promise<StoredChunk[]> {
  const sources = ranked.slice(0, SOURCE_HITS).map((r) => r.chunk);
  const keys = [...new Set(sources.flatMap((c) => productKeys(stripContextHeader(c.content))))];
  const found = await Promise.all(keys.map((key) => store.pagesMentioning(key, MAX_PAGES_PER_NAME + 1)));
  const sourceIds = new Set(sources.map((c) => c.chunkId));
  const pages = new Map(
    found
      .filter((hits) => hits.length <= MAX_PAGES_PER_NAME)
      .flat()
      .filter((c) => !sourceIds.has(c.chunkId))
      .map((c) => [c.chunkId, c]),
  );
  const groups = termGroups(question);
  return [...pages.values()]
    .sort((a, b) => relevance(b, groups) - relevance(a, groups) || a.chunkId - b.chunkId)
    .slice(0, MAX_LINKED_PAGES);
}
