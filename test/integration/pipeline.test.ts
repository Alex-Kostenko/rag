import assert from "node:assert/strict";
import { dirname } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../../src/config.js";
import { createEmbedder, type Embedder } from "../../src/index/embedder.js";
import { ingestFile, listPdfs } from "../../src/index/ingest.js";
import { ChunkStore } from "../../src/index/store.js";
import { retrieve } from "../../src/retrieval/retrieve.js";
import { buildCatalogPdf } from "../fixtures.js";

const url = process.env.TEST_DATABASE_URL;

describe("ingest and retrieval against pgvector", { skip: url ? false : "TEST_DATABASE_URL is not set" }, () => {
  const config = loadConfig({ DATABASE_URL: url, TOP_K: "5" });
  let store: ChunkStore;
  let embedder: Embedder;
  let pdfPath: string;

  before(async () => {
    store = ChunkStore.connect(config.DATABASE_URL);
    await store.init();
    embedder = await createEmbedder(config.EMBED_MODEL);
    pdfPath = await buildCatalogPdf();
  });

  after(async () => {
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
    const table = result.evidence.find((e) => e.kind === "table" && e.content.includes("RAL-905"));
    assert.ok(table, "expected the RAL-905 table chunk in the evidence");
    assert.equal(table.page, 1);
  });

  it("reports identifiers that do not exist in the corpus", async () => {
    const result = await retrieve("What is the rough opening for RAL-999?", { store, embedder, config });
    assert.deepEqual(result.missingIdentifiers, ["RAL999"]);
  });

  it("finds prose by meaning through vector and keyword search", async () => {
    const result = await retrieve("How long is the glass seal covered?", { store, embedder, config });
    assert.ok(result.evidence.some((e) => e.page === 2 && e.label === "Warranty"));
  });
});
