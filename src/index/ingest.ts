import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { INDEX_VERSION, type Config } from "../config.js";
import { log } from "../log.js";
import { enrichPage, needsVision, type EnrichMode } from "../pdf/enrich.js";
import { extractPdf } from "../pdf/extract.js";
import { loadPdf, singlePagePdf } from "../pdf/split.js";
import type { Chunk, ExtractedDocument, PageEnrichment } from "../types.js";
import { lineText } from "../pdf/layout.js";
import { pageSections } from "../text/sections.js";
import { chunkPage } from "./chunker.js";
import type { Embedder } from "./embedder.js";
import type { ChunkStore } from "./store.js";
import { buildSummaryChunk } from "./summary.js";

export interface IngestOptions {
  readonly mode: EnrichMode;
  readonly force: boolean;
}

export interface IngestSummary {
  readonly doc: string;
  readonly status: "indexed" | "unchanged" | "failed";
  readonly chunks: number;
  readonly visionPages: number;
  readonly warnings: readonly string[];
}

export async function listPdfs(dir: string): Promise<string[]> {
  const entries = await readdir(dir);
  return entries.filter((f) => f.toLowerCase().endsWith(".pdf")).sort().map((f) => join(dir, f));
}

export async function ingestFile(
  path: string,
  deps: { store: ChunkStore; embedder: Embedder; config: Config },
  options: IngestOptions,
): Promise<IngestSummary> {
  const extracted = await extractPdf(path);
  const known = await deps.store.documentHash(extracted.doc);
  const fingerprint = `${extracted.sha256}|${deps.config.EMBED_MODEL}|v${INDEX_VERSION}`;
  if (!options.force && known === fingerprint) {
    return { doc: extracted.doc, status: "unchanged", chunks: 0, visionPages: 0, warnings: [] };
  }
  const { enrichments, warnings } = await enrichDocument(path, extracted, deps.config, options.mode);
  const contentChunks = chunkDocument(extracted, enrichments);
  const emptyPages = extracted.pages.filter((p) => p.text.length === 0 && !enrichments.has(p.page));
  const allWarnings = [
    ...warnings,
    ...emptyPages.map((p) => `page ${p.page}: no text layer and no vision extraction (scanned page?)`),
  ];
  if (contentChunks.length === 0) throw new Error("no text or vision content could be extracted");
  const chunks = [...contentChunks, buildSummaryChunk(extracted)];
  const storedHash = warnings.length > 0 ? `${fingerprint}:incomplete` : fingerprint;
  const vectors = await deps.embedder.embedPassages(chunks.map((c) => `${c.label}\n${c.content}`));
  await deps.store.replaceDocument(
    { doc: extracted.doc, sha256: storedHash, pageCount: extracted.pageCount },
    chunks,
    vectors,
  );
  return {
    doc: extracted.doc,
    status: "indexed",
    chunks: chunks.length,
    visionPages: enrichments.size,
    warnings: allWarnings,
  };
}

/** Pages are chunked in order so a section heading carries over to the pages that continue it. */
function chunkDocument(extracted: ExtractedDocument, enrichments: ReadonlyMap<number, PageEnrichment>): Chunk[] {
  const { chunks } = extracted.pages.reduce<{ chunks: Chunk[]; carried: string }>(
    (acc, page) => ({
      chunks: [...acc.chunks, ...chunkPage({ doc: extracted.doc, page, enrichment: enrichments.get(page.page) ?? null, carriedSection: acc.carried })],
      carried: pageSections(page.lines.map(lineText), acc.carried).carry,
    }),
    { chunks: [], carried: "" },
  );
  return chunks;
}

async function enrichDocument(
  path: string,
  extracted: ExtractedDocument,
  config: Config,
  mode: EnrichMode,
): Promise<{ enrichments: Map<number, PageEnrichment>; warnings: string[] }> {
  const targets = extracted.pages.filter((p) => needsVision(p, mode));
  if (targets.length === 0) return { enrichments: new Map(), warnings: [] };
  const source = await loadPdf(new Uint8Array(await readFile(path)));
  const enrichments = new Map<number, PageEnrichment>();
  const warnings: string[] = [];
  for (const page of targets) {
    try {
      log.info(`  vision extraction: ${extracted.doc} p.${page.page}`);
      const pageBytes = await singlePagePdf(source, page.page);
      enrichments.set(page.page, await enrichPage({ sha256: extracted.sha256, page: page.page, pageBytes }, config));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`page ${page.page}: vision extraction failed, text layer only (${message})`);
    }
  }
  return { enrichments, warnings };
}
