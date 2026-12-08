import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { chunkPage, numberAgreement } from "../src/index/chunker.js";
import { needsVision } from "../src/pdf/enrich.js";
import { extractPdf } from "../src/pdf/extract.js";
import type { ExtractedDocument } from "../src/types.js";
import { buildCatalogPdf } from "./fixtures.js";

describe("PDF extraction and chunking", () => {
  let doc: ExtractedDocument;

  before(async () => {
    doc = await extractPdf(await buildCatalogPdf());
  });

  it("reads every page with a stable hash", () => {
    assert.equal(doc.doc, "catalog.pdf");
    assert.equal(doc.pageCount, 2);
    assert.match(doc.sha256, /^[a-f0-9]{64}$/);
    assert.match(doc.pages[0].text, /RAL-905/);
  });

  it("splits table rows into cells", () => {
    const row = doc.pages[0].lines.find((l) => l.cells[0] === "RAL-905");
    assert.deepEqual(row?.cells, ["RAL-905", "35 1/2 in", "47 1/2 in", "36 x 48 in"]);
  });

  it("emits table chunks that repeat the header and carry the caption", () => {
    const chunks = chunkPage({ doc: doc.doc, page: doc.pages[0], enrichment: null });
    const table = chunks.find((c) => c.kind === "table" && c.content.includes("RAL-905"));
    assert.ok(table, "expected a table chunk for RAL-905");
    assert.equal(table.label, "Table 2 Window sizes");
    assert.match(table.content, /Columns: Model \| Width \| Height \| Rough opening/);
    assert.ok(table.identifiers.includes("RAL905"));
    assert.equal(table.page, 1);
  });

  it("emits passage chunks with a heading label", () => {
    const chunks = chunkPage({ doc: doc.doc, page: doc.pages[1], enrichment: null });
    assert.deepEqual(chunks.map((c) => c.kind), ["page", "passage"]);
    assert.match(chunks[0].content, /^File: catalog\.pdf \| Page: 2\n/);
    assert.ok(chunks.every((c) => c.content.startsWith("File: catalog.pdf | Page: 2")));
    chunks.splice(0, 1);
    assert.equal(chunks[0].kind, "passage");
    assert.equal(chunks[0].label, "Warranty");
    assert.equal(chunks[0].page, 2);
  });

  it("replaces heuristic tables with vision tables and scores agreement", () => {
    const enrichment = {
      tables: [{
        label: "Table 2 Window sizes",
        columns: ["Model", "Width", "Height", "Rough opening"],
        rows: [
          ["RAL-905", "35 1/2 in", "47 1/2 in", "36 x 48 in"],
          ["RAL-906", "41 1/2 in", "59 1/2 in", "42 x 60 in"],
          ["RAL-907", "47 1/2 in", "71 1/2 in", "-"],
        ],
        notes: "",
      }],
      figures: [{ label: "Figure 9", kind: "section drawing", description: "Head jamb detail.", callouts: ["99 mm flange"] }],
    };
    const chunks = chunkPage({ doc: doc.doc, page: doc.pages[0], enrichment });
    const tables = chunks.filter((c) => c.kind === "table");
    assert.equal(tables.length, 1);
    assert.equal(tables[0].method, "vision");
    assert.equal(tables[0].textAgreement, 1);
    const figure = chunks.find((c) => c.kind === "figure");
    assert.equal(figure?.textAgreement, 0);
  });

  it("keeps text-layer tables that vision extraction missed", () => {
    const enrichment = {
      tables: [{ label: "Other table", columns: ["Code", "Color"], rows: [["C1", "White"]], notes: "" }],
      figures: [],
    };
    const chunks = chunkPage({ doc: doc.doc, page: doc.pages[0], enrichment });
    assert.ok(chunks.some((c) => c.kind === "table" && c.method === "text-layer" && c.content.includes("RAL-905")));
  });

  it("flags table pages for vision in auto mode and respects none/all", () => {
    assert.equal(needsVision(doc.pages[0], "auto"), true);
    assert.equal(needsVision(doc.pages[0], "none"), false);
    assert.equal(needsVision(doc.pages[1], "all"), true);
  });

  it("returns null agreement when there are no numbers", () => {
    assert.equal(numberAgreement("no digits here", "page text"), null);
  });
});
