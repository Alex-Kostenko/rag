# Implementation and evaluation plan

Team: two engineers (A and B), four weeks. The prototype in this repository covers the end-to-end path; the plan turns it into something that can be released to real users with evidence that it works.

## Principle

Build the evaluation before improving the system. Every later decision (which model, whether vision is worth its cost, chunk sizes, retrieval weights) is settled by a number from the gold set, not by trying a few questions by hand.

## Week by week

### Week 1: measurement first

- **A: gold set.** Write 120 questions against the six PDFs with the people who will use the system (estimators, installers, support). For each: expected status, expected document and page, the facts the answer must contain. Mix: 35% table lookups, 15% diagram questions, 20% prose, 10% cross-document, 15% unanswerable (missing value, nonexistent model, out-of-scope), 5% conflicting sources. Two people label each question; disagreements are discussed and resolved before the item enters the set.
- **B: extraction audit.** Run ingest over the six PDFs and review every page in a side-by-side view (page image next to chunks). Count missed tables, broken rows, figures with no chunk, and pages with no text layer. This decides how much of week 2 goes to extraction.
- **Both:** run `npm run eval` on the prototype to get a baseline. Split the gold set 80/40 into development and held-out test; the test set is scored only at the end of each week.

### Week 2: extraction and retrieval

- **A: extraction fixes from the audit.** Tables that span pages (carry the header forward), multi-column layouts, scanned pages, footnote markers attached to cells. Add a regression test with a fixture page for every class of failure found.
- **B: retrieval quality.** Measure retrieval alone: is the expected page among the twelve evidence blocks (recall@12)? Tune fusion weights, per-document cap and chunk size against that number. Add synonym expansion for domain terms where recall is low ("rough opening", "RO", "framed opening").
- Target by end of week: retrieval recall@12 of at least 95% on answerable development questions.

### Week 3: answer quality and failure handling

- **A: verifier and judge.** Add an LLM judge to the evaluation (not to the request path) that reads each claim and its cited quote and decides whether the quote supports the claim. Calibrate it against 100 human judgments; use it only if it agrees with humans at least 90% of the time.
- **B: model and cost.** Compare answering with Claude Opus 5.5 against Claude Sonnet 5.5 and Claude Haiku 5.5, and vision extraction on all pages against flagged pages only. Pick the cheapest configuration that meets the release bar.
- **Both:** a thin web page or Slack command over `ask` with links that open the PDF at the cited page and highlight the quote. Reviewers need this to check answers quickly.

### Week 4: pilot and hardening

- Pilot with five to ten real users for a week; every answer has a thumbs up/down and a "wrong citation" button. Every flagged answer is reviewed and, if useful, added to the gold set.
- Logging of question, evidence ids, draft, verifier result, latency and cost for every request.
- Re-index on document change (already keyed by file hash), basic rate limiting, timeouts.
- Final run on the held-out test set; release decision.

## Left for later

- Unit conversion and arithmetic across rows ("which models fit a 40 inch opening")
- Follow-up questions in a conversation
- Access control per document, multi-tenant indexes
- Automatic detection that a document supersedes another (revision dates, errata)
- Scaling past a few hundred documents (approximate index tuning, sharding)
- Fine-tuned or domain-specific embeddings

## How accuracy is checked

| Question | Metric | How it is measured |
| --- | --- | --- |
| Is the answer right? | Expected content present | Facts listed in the gold item appear in the answer (automatic), plus human review of a sample |
| Is it the right kind of answer? | Status accuracy | System status (answered, partial, not found, conflict) equals the gold status |
| Do the citations support it? | Claim support rate | Share of claims that pass the deterministic verifier; for the judge-calibrated subset, share the judge says are actually supported |
| Are the right pages cited? | Source page recall and precision | Cited document and page pairs against the gold pairs |
| Does it refuse when it should? | Abstention recall | Share of unanswerable questions answered with not found |
| Does it refuse when it should not? | False abstention rate | Share of answerable questions answered with not found |
| Does it surface disagreement? | Conflict recall | Share of conflict questions where both values and both sources appear |

`npm run eval` computes all of these except the human and judge columns and writes `results/eval-report.md`.

Two kinds of error get special attention because they cost the most: a confident wrong value (status answered, content wrong) and a wrong citation (claim passes the verifier but the cited page is not the source). Each one found is reviewed by hand and turned into a regression item.

## Release bar

Measured on the held-out test set (40 questions) and the pilot:

| Metric | Bar |
| --- | --- |
| Confident wrong answers (status answered, a stated value is wrong) | 0 on the test set, at most 1% in the pilot |
| Claims that pass citation verification | at least 98% |
| Claims a human or calibrated judge agrees are supported by the cited quote | at least 95% |
| Source page recall | at least 90% |
| Abstention recall on unanswerable questions | at least 95% |
| False abstention rate on answerable questions | at most 10% |
| Conflict questions with both sources cited | at least 90% |
| Median latency per answer | under 15 seconds |
| Pilot users who would use it instead of searching the PDFs | a majority |

The asymmetry is deliberate. A system that sometimes says "not found" when the answer exists is annoying; one that states a wrong rough opening with a citation is dangerous, because the citation makes people trust it. The bar is strict on the second and tolerant on the first.
