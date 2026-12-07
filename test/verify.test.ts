import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatAnswer } from "../src/answer/format.js";
import type { DraftAnswer } from "../src/answer/schema.js";
import { noEvidenceAnswer, numberPresent, quoteMatches, verifyDraft } from "../src/answer/verify.js";
import { evidence } from "./fixtures.js";

const draft = (overrides: Partial<DraftAnswer> = {}): DraftAnswer => ({
  status: "answered",
  answer: "The rough opening for RAL-905 is 36 x 48 in [E1].",
  claims: [{ statement: "RAL-905 rough opening is 36 x 48 in", evidence_ids: ["E1"], quotes: ["RAL-905 | 35 1/2 in | 47 1/2 in | 36 x 48 in"] }],
  gaps: [],
  conflicts: [],
  checked_evidence_ids: [],
  ...overrides,
});

describe("citation verification", () => {
  it("matches quotes despite separators, case and unicode fractions", () => {
    assert.equal(quoteMatches("ral-905 35½ in", evidence().content), true);
    assert.equal(quoteMatches("RAL-905 | 40 x 50 in", evidence().content), false);
    assert.equal(quoteMatches("", evidence().content), false);
  });

  it("checks numbers on boundaries", () => {
    assert.equal(numberPresent("48", "36 x 48 in"), true);
    assert.equal(numberPresent("4", "36 x 48 in"), false);
  });

  it("accepts a fully supported answer", () => {
    const result = verifyDraft("q", draft(), [evidence()], []);
    assert.equal(result.status, "answered");
    assert.equal(result.claims[0].supported, true);
    assert.equal(result.claims[0].citations[0].page, 4);
    assert.ok(result.claims[0].citations[0].quote);
  });

  it("downgrades to partial when one claim has an invented number", () => {
    const claims = [
      ...draft().claims,
      { statement: "It weighs 52 lb", evidence_ids: ["E1"], quotes: ["RAL-905"] },
    ];
    const result = verifyDraft("q", draft({ claims }), [evidence()], []);
    assert.equal(result.status, "partial");
    assert.match(result.gaps.join(" "), /value 52 does not appear/);
  });

  it("marks answers unverified when no claim checks out", () => {
    const claims = [{ statement: "Rough opening is 40 x 50 in", evidence_ids: ["E9"], quotes: ["40 x 50"] }];
    const result = verifyDraft("q", draft({ claims }), [evidence()], []);
    assert.equal(result.status, "unverified");
    assert.match(result.claims[0].issues.join(" "), /unknown evidence id E9/);
  });

  it("rejects a claim when any quote is fabricated or too short", () => {
    const mixed = [{ statement: "RAL-905 rough opening is 36 x 48 in", evidence_ids: ["E1"], quotes: ["36 x 48 in", "approved for coastal zones"] }];
    assert.equal(verifyDraft("q", draft({ claims: mixed }), [evidence()], []).status, "unverified");
    const short = [{ statement: "RAL-905 rough opening is 36 x 48 in", evidence_ids: ["E1"], quotes: ["in"] }];
    assert.equal(verifyDraft("q", draft({ claims: short }), [evidence()], []).status, "unverified");
  });

  it("does not accept an answered status without claims", () => {
    assert.equal(verifyDraft("q", draft({ claims: [] }), [evidence()], []).status, "unverified");
  });

  it("flags conflict values that the cited evidence does not contain", () => {
    const conflicts = [{ topic: "Rough opening", positions: [{ value: "40 x 50 in", evidence_ids: ["E1"] }, { value: "36 x 48 in", evidence_ids: ["E5"] }] }];
    const result = verifyDraft("q", draft({ status: "conflict", claims: [], conflicts }), [evidence()], []);
    assert.match(result.gaps.join(" "), /40, 50 not in cited evidence/);
    assert.match(result.gaps.join(" "), /no valid citation/);
  });

  it("keeps not_found answers and resolves checked entries", () => {
    const result = verifyDraft("q", draft({ status: "not_found", claims: [], checked_evidence_ids: ["E1", "E7"] }), [evidence()], []);
    assert.equal(result.status, "not_found");
    assert.equal(result.checked.length, 1);
  });

  it("formats sources, conflicts and gaps", () => {
    const conflicts = [{ topic: "Rough opening", positions: [{ value: "36 x 48 in", evidence_ids: ["E1"] }, { value: "36 x 49 in", evidence_ids: ["E2"] }] }];
    const e2 = evidence({ id: "E2", doc: "install.pdf", page: 7, method: "vision", textAgreement: 0.5, content: "Row: RAL-905 | 36 x 49 in" });
    const text = formatAnswer(verifyDraft("q", draft({ status: "conflict", conflicts, gaps: ["Revision dates not given"] }), [evidence(), e2], ["note"]));
    assert.match(text, /Status: Sources disagree/);
    assert.match(text, /install\.pdf p\. 7/);
    assert.match(text, /catalog\.pdf, p\. 4, table "Table 2 Window sizes"/);
    assert.match(text, /Revision dates not given/);
  });

  it("builds an explicit no-evidence answer", () => {
    const result = noEvidenceAnswer("q", ["n"]);
    assert.equal(result.status, "no_evidence");
    assert.match(formatAnswer(result), /No relevant evidence found/);
  });
});
