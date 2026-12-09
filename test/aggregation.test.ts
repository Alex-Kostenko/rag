import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyClaim } from "../src/answer/verify.js";
import { buildSummaryChunk, parseCard } from "../src/index/summary.js";
import { isAggregationQuery, matchDocuments } from "../src/retrieval/aggregate.js";
import type { ExtractedPage, TextLine } from "../src/types.js";
import { evidence } from "./fixtures.js";

const line = (cells: string[], starts: number[]): TextLine => ({ y: 0, cells, starts, fontSize: 10 });

function page(n: number, lines: TextLine[]): ExtractedPage {
  const text = lines.map((l) => l.cells.join(" | ")).join("\n");
  return { page: n, lines, text, signals: { imageCount: 0, pathOpCount: 0, textChars: text.length } };
}

const card = (n: number, id: string, qty: number): ExtractedPage =>
  page(n, [
    line(["מגידו", "בניין", "מספר :"], [364, 323, 143]),
    line(["שם הפרויקט", "טיפוס", "חלון הזזה"], [454, 321, 196]),
    line(["דו כנפי"], [196]),
    line(["מגרש", id], [479, 116]),
    line(["כמות", `${qty} יחידות`, "300w/210h"], [481, 360, 220]),
    line(["מהדורה", "תאריך"], [139, 99]),
    line(["פתח בניה", "300w/210h"], [466, 220]),
    line(["מיקום", 'ממ"דים'], [466, 380]),
  ]);

describe("document summary", () => {
  it("reads id, title, quantity, size and location from a product card", () => {
    assert.deepEqual(parseCard(card(1, "מ- 1", 9)), {
      page: 1, id: "מ-1", title: "חלון הזזה דו כנפי", quantity: 9, size: "300w/210h", location: 'ממ"דים',
    });
  });

  it("lists every page and totals the quantities", () => {
    const pages = [card(1, "א-1", 7), card(2, "א-2", 19), page(3, [line(["נספח"], [10])])];
    const chunk = buildSummaryChunk({ doc: "a.pdf", sha256: "x", pageCount: 3, pages });
    assert.equal(chunk.kind, "document_summary");
    assert.equal(chunk.page, 0);
    assert.match(chunk.content, /^File: a\.pdf \| Total pages: 3\n/);
    assert.match(chunk.content, /א-2 \| page 2 \| .* \| qty 19/);
    assert.match(chunk.content, /7 \+ 19 = 26/);
    assert.match(chunk.content, /page 3 \| נספח/);
  });
});

describe("aggregation routing", () => {
  const corpus = ["כל הפריטים  הגאונים.pdf", "רשימת אלומיניום.pdf", "רשימת מסגרות.pdf"];

  it("detects counting and listing questions", () => {
    for (const q of ["מהו סך כל החלונות?", 'כמה סה"כ?', "פרט את כל הפריטים", "перелічи всі вікна", "How many windows in total?"]) {
      assert.ok(isAggregationQuery(q), q);
    }
    assert.ok(!isAggregationQuery("מה גודל חלון א-5?"));
  });

  it("treats a requirement asked about all items of a kind as a whole-document question", () => {
    for (const q of ["איזה זיגוג נדרש בחלונות האלומיניום?", "באיזה גוון נצבעות הדלתות?", "מה החומר של דלתות הכניסה?"]) {
      assert.ok(isAggregationQuery(q), q);
    }
    assert.ok(!isAggregationQuery("איזה זיגוג נדרש בחלון א-5?"));
    assert.ok(!isAggregationQuery("מה עובי הדלת של הממ\"ד?"));
  });

  it("picks the document the question names, ignoring generic words", () => {
    assert.deepEqual(matchDocuments("סך כל היחידות במפרט האלומיניום של מגידו", corpus), ["רשימת אלומיניום.pdf"]);
    assert.deepEqual(matchDocuments("כל הפריטים ברשימת המסגרות", corpus), ["רשימת מסגרות.pdf"]);
    assert.deepEqual(matchDocuments("כמה יחידות?", corpus), []);
  });
});

describe("verifying computed totals", () => {
  const byId = new Map([["E1", evidence({ content: "qty 7\nqty 19" })]]);
  const claim = (statement: string) => ({ statement, evidence_ids: ["E1"], quotes: ["qty 19"] });

  it("accepts a total whose arithmetic is shown and correct", () => {
    assert.ok(verifyClaim(claim("Total is 7 + 19 = 26 units"), byId).supported);
  });

  it("rejects wrong arithmetic and addends missing from the evidence", () => {
    assert.ok(!verifyClaim(claim("Total is 7 + 19 = 27 units"), byId).supported);
    assert.ok(!verifyClaim(claim("Total is 7 + 20 = 27 units"), byId).supported);
  });
});
