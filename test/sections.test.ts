import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contextHeader, stripContextHeader } from "../src/index/page-chunk.js";
import { TOC_SECTION, isTocPage, numberedHeading, pageSections } from "../src/text/sections.js";
import { keywordTerms } from "../src/text/hebrew-terms.js";

describe("numberedHeading", () => {
  it("recognises dotted section numbers and chapters", () => {
    assert.equal(numberedHeading("4.1.3 גנרטור"), "4.1.3 גנרטור");
    assert.equal(numberedHeading("1.2 מטרת חוות הדעת"), "1.2 מטרת חוות הדעת");
    assert.equal(numberedHeading("פ רק 1 - מבוא והקדמה"), "פ רק 1 - מבוא והקדמה");
    assert.equal(numberedHeading("4.1.2.1 חישוב מפלסי הרעש"), "4.1.2.1 חישוב מפלסי הרעש");
  });

  it("rejects measurements, sentences and table rows", () => {
    assert.equal(numberedHeading("73.5 dB(A) ממרחק 1 מ'"), null);
    assert.equal(numberedHeading("56 | 14 | 23 | - | 5 | עד 28"), null);
    assert.equal(numberedHeading("הספק משוער כ 165 KVA."), null);
    assert.equal(numberedHeading("4.1.3"), null);
  });
});

describe("isTocPage", () => {
  const toc = [
    "תוכן עניינים",
    "1.1 תיאור כללי של הפרויקט ............................ 3",
    "4.1.3 גנרטור...................................................19",
    "4.1.4 משאבות ......................................................21",
  ].join("\n");

  it("detects pages made of dotted-leader lines", () => {
    assert.equal(isTocPage(toc), true);
  });

  it("keeps a body page that merely mentions the contents heading", () => {
    assert.equal(isTocPage("4.1.3 גנרטור\nראה תוכן עניינים לפירוט.\nהספק משוער כ 165 KVA."), false);
  });
});

describe("pageSections", () => {
  const lines = ["4.1.2 מפוחי אוורור", "טקסט", "4.1.2.1 חישוב מפלסי הרעש", "טקסט"];

  it("lists every heading on the page", () => {
    assert.deepEqual(pageSections(lines, "4.1.1 קודם").headings, ["4.1.2 מפוחי אוורור", "4.1.2.1 חישוב מפלסי הרעש"]);
  });

  it("carries the previous section onto a page without headings", () => {
    const result = pageSections(["רק טקסט"], "4.1.3 גנרטור");
    assert.deepEqual(result.headings, []);
    assert.equal(result.last, "4.1.3 גנרטור");
  });

  it("labels table-of-contents pages", () => {
    const result = pageSections(["תוכן עניינים", "1.1 א ..... 3", "1.2 ב ..... 4", "1.3 ג ..... 5"], "");
    assert.equal(result.last, TOC_SECTION);
  });
});

describe("context header with section", () => {
  it("adds the section and strips it again", () => {
    const header = contextHeader("a.pdf", 19, null, "4.1.3 גנרטור");
    assert.equal(header, "File: a.pdf | Page: 19 | Section: 4.1.3 גנרטור");
    assert.equal(stripContextHeader(`${header}\nbody`), "body");
    assert.equal(stripContextHeader("File: a.pdf | Page: 5 | Section: x | Item: א-5\nbody"), "body");
  });
});

describe("keywordTerms", () => {
  const q = "מהו ההספק המשוער של הגנרטור בפרויקט הגאונים 6-8 ומהי הערת האקוסטיקאי לגביו?";

  it("drops stopwords and adds prefix-stripped stems", () => {
    const { hebrew } = keywordTerms(q);
    assert.ok(hebrew.includes("הגנרטור"));
    assert.ok(hebrew.includes("גנרטור"));
    assert.ok(hebrew.includes("הספק"));
    assert.ok(!hebrew.includes("של") && !hebrew.includes("מהו"));
  });

  it("expands stems with common prefixes so inflected forms match", () => {
    const { hebrew } = keywordTerms("גנרטור");
    for (const form of ["הגנרטור", "לגנרטור", "בגנרטור", "ולגנרטור"]) assert.ok(hebrew.includes(form), form);
  });

  it("keeps Latin and digits for the english search path", () => {
    assert.match(keywordTerms("KVA של 165 הגנרטור").latin, /KVA/);
    assert.doesNotMatch(keywordTerms("KVA של הגנרטור").latin, /[֐-׿]/);
  });

  it("returns nothing for an empty question", () => {
    assert.deepEqual(keywordTerms("   "), { latin: "", hebrew: [] });
  });
});
