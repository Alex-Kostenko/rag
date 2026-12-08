import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsVision } from "../src/pdf/enrich.js";
import { keywordTerms } from "../src/text/hebrew-terms.js";
import { productKeys } from "../src/text/product-names.js";

describe("Hebrew word forms and synonyms", () => {
  const { hebrew } = keywordTerms("אילו בולמי זעזועים למזגנים מומלצים?");

  it("matches singular forms with final letters, even when the root starts with a prefix letter", () => {
    assert.ok(hebrew.includes("מזגן"));
    assert.ok(hebrew.includes("בולם"));
  });

  it("adds the drawing's synonym for shock", () => {
    assert.ok(hebrew.includes("רעידות"));
  });
});

describe("product names", () => {
  it("gives one key to every spelling", () => {
    for (const text of ["בולמי Super W.pads של מייסון", 'דגם super "w" pad', "בולם רעידות דגם: super-w-pad"]) {
      assert.deepEqual(productKeys(text), ["superwpad"], text);
    }
  });

  it("ignores English prose without Hebrew around it", () => {
    assert.deepEqual(productKeys("Rendered view of an air-conditioning unit"), []);
  });
});

describe("drawing pages", () => {
  it("are sent to vision when the text layer is empty", () => {
    const signals = { imageCount: 33, pathOpCount: 3943, textChars: 0 };
    assert.ok(needsVision({ page: 27, lines: [], text: "", signals }, "auto"));
  });
});
