import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOC_SECTION } from "../src/text/sections.js";
import type { StoredChunk } from "../src/index/store.js";
import { demoteToc, promoteByBestScore, rerankCandidates, type Reranker } from "../src/retrieval/rerank.js";

const chunk = (chunkId: number, page: number, over: Partial<StoredChunk> = {}): StoredChunk => ({
  chunkId, doc: "a.pdf", page, kind: "passage", label: "L", content: `c${chunkId}`, method: "text-layer",
  identifiers: [], textAgreement: null, section: "", ...over,
});

describe("demoteToc", () => {
  it("pushes table-of-contents chunks below equally scored body chunks", () => {
    const toc = chunk(1, 2, { section: TOC_SECTION });
    const body = chunk(2, 19);
    const out = demoteToc([{ chunk: toc, score: 0.5 }, { chunk: body, score: 0.4 }]);
    assert.deepEqual(out.map((o) => o.chunk.chunkId), [2, 1]);
  });
});

describe("rerankCandidates", () => {
  const fake: Reranker = { rerank: async (_q, texts) => texts.map((t) => (t.includes("c3") ? 0.9 : 0.1)) };

  it("orders candidates by reranker score and keeps the cut", async () => {
    const cands = [1, 2, 3].map((id) => ({ chunk: chunk(id, id), score: 1 - id / 10 }));
    const out = await rerankCandidates("q", cands, fake, 2);
    assert.deepEqual(out.map((o) => o.chunk.chunkId), [3, 1]);
  });

  it("rejects a score list of the wrong length", async () => {
    const bad: Reranker = { rerank: async () => [1] };
    await assert.rejects(rerankCandidates("q", [{ chunk: chunk(1, 1), score: 1 }, { chunk: chunk(2, 2), score: 1 }], bad, 2), /scores/);
  });
});

describe("promoteByBestScore", () => {
  it("scores a page by its best fragment, not by the sum of its fragments", () => {
    const page19 = chunk(10, 19, { kind: "page" });
    const page15 = chunk(11, 15, { kind: "page" });
    const ranked = [
      { chunk: chunk(1, 15), score: 0.6 },
      { chunk: chunk(2, 15), score: 0.55 },
      { chunk: chunk(3, 15), score: 0.5 },
      { chunk: chunk(4, 19), score: 0.9 },
    ];
    const out = promoteByBestScore(ranked, [page19, page15]);
    assert.deepEqual(out.map((o) => [o.chunk.chunkId, o.score]), [[10, 0.9], [11, 0.6]]);
  });
});
