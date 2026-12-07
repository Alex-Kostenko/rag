import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alignToHeader, bodyFontSize, groupIntoLines, isCaption, splitBlocks } from "../src/pdf/layout.js";
import { containsNumber, extractIdentifiers, extractNumbers, normalizeForMatch } from "../src/text/identifiers.js";

describe("identifiers", () => {
  it("extracts and normalizes model codes", () => {
    assert.deepEqual(extractIdentifiers("What rough opening is required for window model RAL-905?"), ["RAL905"]);
    assert.deepEqual(extractIdentifiers("Compare XJ200 and xj-200 with AB/12"), ["XJ200", "AB12"]);
  });

  it("ignores plain words, units and dimensions", () => {
    assert.deepEqual(extractIdentifiers("a 36in wide 2x4 frame at 120V"), []);
  });

  it("extracts numbers including fractions", () => {
    assert.deepEqual(extractNumbers("35 1/2 in by 1,200 mm"), ["35 1/2", "1,200"]);
  });

  it("matches numbers only as whole values", () => {
    assert.equal(containsNumber("width 6.5 in", "6"), false);
    assert.equal(containsNumber("3,500 lb", "3"), false);
    assert.equal(containsNumber("47 1/2 in", "47"), false);
    assert.equal(containsNumber("47 1/2 in", "47 1/2"), true);
    assert.equal(containsNumber("36 x 48 in", "48"), true);
  });

  it("normalizes dashes, quotes and table separators", () => {
    assert.equal(normalizeForMatch("RAL–905 | 36”  x 48"), 'ral-905 36" x 48');
  });
});

describe("layout", () => {
  const item = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, height: 10 });

  it("groups items into lines and splits wide gaps into cells", () => {
    const lines = groupIntoLines([item("Model", 50, 700), item("Width", 200, 700), item("Hello", 50, 680), item("world", 78, 680)]);
    assert.deepEqual(lines.map((l) => l.cells), [["Model", "Width"], ["Hello world"]]);
  });

  it("detects table runs of three or more multi-cell lines", () => {
    const row = (y: number) => ({ y, cells: ["a", "b", "c"], fontSize: 10 });
    const text = (y: number) => ({ y, cells: ["plain text"], fontSize: 10 });
    const blocks = splitBlocks([text(1), row(2), row(3), row(4), text(5), row(6)]);
    assert.deepEqual(blocks.map((b) => [b.kind, b.lines.length]), [["text", 1], ["table", 3], ["text", 2]]);
  });

  it("continues a table through rows with blank cells and aligns them to the header", () => {
    const header = { y: 1, cells: ["Model", "Width", "Rough opening"], starts: [50, 170, 300], fontSize: 10 };
    const sparse = { y: 2, cells: ["RAL-907", "47 1/2 in"], starts: [50, 170], fontSize: 10 };
    const full = { y: 3, cells: ["RAL-905", "35 1/2 in", "36 x 48 in"], starts: [50, 170, 300], fontSize: 10 };
    const blocks = splitBlocks([header, full, sparse, full]);
    assert.deepEqual(blocks.map((b) => [b.kind, b.lines.length]), [["table", 4]]);
    assert.deepEqual(alignToHeader(header, { ...sparse, cells: ["RAL-907", "36 x 48 in"], starts: [50, 302] }), ["RAL-907", "", "36 x 48 in"]);
  });

  it("recognizes captions and body font size", () => {
    assert.equal(isCaption("Figure 3 Head detail"), true);
    assert.equal(isCaption("The figure shows"), false);
    assert.equal(isCaption("Detailed instructions follow"), false);
    assert.equal(isCaption("Fig. 2 Sill"), true);
    assert.equal(bodyFontSize([{ y: 1, cells: ["x"], fontSize: 10 }, { y: 2, cells: ["y"], fontSize: 10 }, { y: 3, cells: ["T"], fontSize: 18 }]), 10);
  });
});
