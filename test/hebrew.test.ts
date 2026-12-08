import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPageChunk, contextHeader, pageItemId, stripContextHeader } from "../src/index/page-chunk.js";
import { alignToHeader, groupIntoLines, lineText, type PositionedItem } from "../src/pdf/layout.js";
import { promoteToPages } from "../src/retrieval/fuse.js";
import type { StoredChunk } from "../src/index/store.js";
import { extractIdentifiers, extractItemIds, normalizeItemIds } from "../src/text/identifiers.js";
import type { Chunk, ExtractedPage } from "../src/types.js";
import { verifyClaim } from "../src/answer/verify.js";
import { evidence } from "./fixtures.js";

const item = (str: string, x: number, y = 100, width = str.length * 5): PositionedItem => ({ str, x, y, width, height: 10 });

describe("RTL line reconstruction", () => {
  it("reads a Hebrew line right to left and keeps the item id in logical order", () => {
    // visual left-to-right: 5 - א   (pdf.js splits at the hyphen)
    const [line] = groupIntoLines([item("5", 119, 693, 5), item("-", 127, 693, 3), item("א", 130, 693, 5)]);
    assert.equal(normalizeItemIds(lineText(line)), "א-5");
  });

  it("keeps embedded Latin/number runs left to right inside Hebrew text", () => {
    const [line] = groupIntoLines([
      item("בגוון שחור", 350, 263, 35),
      item("RAL", 387, 263, 18),
      item("9005", 406, 263, 20),
      item("ט", 427, 263, 5),
      item('"', 432, 263, 3),
      item("מק", 435, 263, 10),
    ]);
    assert.match(lineText(line), /^מק"ט RAL 9005 בגוון שחור$/);
  });

  it("orders table cells right to left on Hebrew rows and keeps Latin rows untouched", () => {
    const [hebrew] = groupIntoLines([item("כמות", 481, 669, 20), item("24 יחידות", 360, 669, 45), item("50w/80h", 225, 667, 35)]);
    assert.deepEqual(hebrew.cells, ["כמות", "24 יחידות", "50w/80h"]);
    const [latin] = groupIntoLines([item("Model", 50), item("Width", 200), item("Height", 350)]);
    assert.deepEqual(latin.cells, ["Model", "Width", "Height"]);
  });

  it("aligns a left-to-right numeric row to a right-to-left header by position", () => {
    const [header] = groupIntoLines([item("כמות", 481, 700, 20), item("מידות", 360, 700, 25), item("סוג", 225, 700, 15)]);
    const [row] = groupIntoLines([item("24", 485, 680, 10), item("50/80", 360, 680, 25), item("A", 225, 680, 5)]);
    assert.deepEqual(alignToHeader(header, row), ["24", "50/80", "A"]);
  });
});

describe("Hebrew item identifiers", () => {
  it("normalizes spaced and reversed item ids", () => {
    assert.equal(normalizeItemIds("חלון א - 5 רחצה"), "חלון א-5 רחצה");
    assert.deepEqual(extractItemIds("מהן המידות של חלון א-5?"), ["א-5"]);
    assert.deepEqual(extractItemIds("5 -א | מגרש"), ["א-5"]);
  });

  it("indexes them as searchable identifiers next to Latin model numbers", () => {
    assert.deepEqual(extractIdentifiers("חלון א-5 | 50w/80h").sort(), ["50W80H", "א5"]);
  });

  it("does not treat a longer Hebrew word before a dash as an item id", () => {
    assert.deepEqual(extractItemIds("חלון-5"), []);
    assert.deepEqual(extractItemIds('בעובי לא פחות מ-4 מ"מ'), []);
  });
});

const page = (text: string, n = 5): ExtractedPage => ({
  page: n, lines: [], text, signals: { imageCount: 0, pathOpCount: 0, textChars: text.length },
});

describe("page-level chunk", () => {
  const text = "מספר: א-5 | בניין\nכמות | 24 יחידות\nמידות | 50w/80h";

  it("prefixes file, page and item and holds the whole page", () => {
    const chunk = buildPageChunk("רשימת אלומיניום.pdf", page(text), []);
    assert.ok(chunk);
    assert.equal(chunk.kind, "page");
    assert.ok(chunk.content.startsWith("File: רשימת אלומיניום.pdf | Page: 5 | Item: א-5\n"));
    assert.match(chunk.content, /24 יחידות/);
    assert.ok(chunk.identifiers.includes("א5"));
  });

  it("finds the first item id of the page and omits Item when there is none", () => {
    assert.equal(pageItemId(text), "א-5");
    assert.equal(contextHeader("a.pdf", 2, null), "File: a.pdf | Page: 2");
  });

  it("skips pages that are too long to be one chunk and empty pages", () => {
    assert.equal(buildPageChunk("a.pdf", page("x ".repeat(5000)), []), null);
    assert.equal(buildPageChunk("a.pdf", page(""), []), null);
  });

  it("carries vision-extracted tables and figures into the page chunk", () => {
    const vision: Chunk = {
      doc: "a.pdf", page: 5, kind: "table", label: "T", section: "", content: "Row: 24 | 50w/80h", method: "vision",
      identifiers: [], textAgreement: 0.9,
    };
    const chunk = buildPageChunk("a.pdf", page(text), [vision]);
    assert.match(chunk?.content ?? "", /Row: 24 \| 50w\/80h/);
    assert.equal(chunk?.method, "vision");
  });

  it("strips the header so it cannot satisfy quote or number checks", () => {
    assert.equal(stripContextHeader("File: a.pdf | Page: 5 | Item: א-5\nbody 24"), "body 24");
    assert.equal(stripContextHeader("no header"), "no header");
    const e = evidence({ content: "File: a.pdf | Page: 7\nsome text" });
    const claim = verifyClaim({ statement: "The page is 7", evidence_ids: ["E1"], quotes: ["some text"] }, new Map([["E1", e]]));
    assert.equal(claim.supported, false);
  });
});

describe("parent-document promotion", () => {
  const stored = (chunkId: number, kind: StoredChunk["kind"], pageNo = 5): StoredChunk => ({
    chunkId, doc: "a.pdf", page: pageNo, kind, label: "L", section: "", content: "c", method: "text-layer", identifiers: [], textAgreement: null,
  });

  it("replaces fragments by their page chunk and sums their scores", () => {
    const parent = stored(100, "page");
    const fused = [
      { chunk: stored(1, "passage"), score: 0.3 },
      { chunk: stored(2, "table"), score: 0.2 },
      { chunk: stored(3, "passage", 9), score: 0.1 },
    ];
    const promoted = promoteToPages(fused, [parent]);
    assert.deepEqual(promoted.map((p) => p.chunk.chunkId), [100, 3]);
    assert.ok(Math.abs(promoted[0].score - 0.5) < 1e-9);
  });
});
