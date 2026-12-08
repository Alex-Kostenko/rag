import assert from "node:assert/strict";
import { dirname } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../../src/config.js";
import { createEmbedder, type Embedder } from "../../src/index/embedder.js";
import { ingestFile, listPdfs } from "../../src/index/ingest.js";
import { ChunkStore } from "../../src/index/store.js";
import { retrieve } from "../../src/retrieval/retrieve.js";
import { buildCatalogPdf } from "../fixtures.js";
import { ensureTestDatabase, resolveTestDatabaseUrl } from "./test-db.js";

const url = resolveTestDatabaseUrl();

describe("ingest and retrieval against pgvector", { skip: url ? false : "neither TEST_DATABASE_URL nor DATABASE_URL is set" }, () => {
  const config = loadConfig({ DATABASE_URL: url ?? undefined, TOP_K: "5" });
  let store: ChunkStore;
  let embedder: Embedder;
  let pdfPath: string;

  before(async () => {
    await ensureTestDatabase(config.DATABASE_URL);
    store = ChunkStore.connect(config.DATABASE_URL);
    await store.init();
    embedder = await createEmbedder(config.EMBED_MODEL);
    pdfPath = await buildCatalogPdf();
  });

  after(async () => {
    await store.deleteDocument("catalog.pdf");
    await store.close();
  });

  it("indexes a PDF and skips it when unchanged", async () => {
    const [file] = await listPdfs(dirname(pdfPath));
    const deps = { store, embedder, config };
    const first = await ingestFile(file, deps, { mode: "none", force: true });
    assert.equal(first.status, "indexed");
    assert.ok(first.chunks >= 2);
    const second = await ingestFile(file, deps, { mode: "none", force: false });
    assert.equal(second.status, "unchanged");
    assert.ok((await store.listDocuments()).includes("catalog.pdf"));
  });

  it("ranks the exact table row first for a model number question", async () => {
    const result = await retrieve("What rough opening is required for window model RAL-905?", { store, embedder, config });
    assert.deepEqual(result.queryIdentifiers, ["RAL905"]);
    assert.deepEqual(result.missingIdentifiers, []);
    const card = result.evidence.find((e) => e.content.includes("RAL-905"));
    assert.ok(card, "expected the page holding RAL-905 in the evidence");
    assert.equal(card.kind, "page");
    assert.equal(card.page, 1);
    assert.match(card.content, /^File: catalog\.pdf \| Page: 1\n/);
  });

  it("reports identifiers that do not exist in the corpus", async () => {
    const result = await retrieve("What is the rough opening for RAL-999?", { store, embedder, config });
    assert.deepEqual(result.missingIdentifiers, ["RAL999"]);
  });

  it("finds prose by meaning through vector and keyword search", async () => {
    const result = await retrieve("How long is the glass seal covered?", { store, embedder, config });
    assert.ok(result.evidence.some((e) => e.page === 2 && /covered for 20 years/.test(e.content)));
  });
});
