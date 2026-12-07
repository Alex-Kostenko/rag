# System design: question answering across PDFs

## Goal

A person asks a question in plain language and gets an answer they can check. Every fact in the answer points to a document, a page, and the table, figure or passage it came from, with a short quote. When the PDFs do not contain the answer, the system says so and shows what it looked at instead of guessing.

## Pipeline

```mermaid
flowchart TD
    subgraph Ingest["Ingest (offline, once per PDF version)"]
        A[PDF files] --> B[pdf.js text layer<br/>positioned text items per page]
        B --> C[Layout analysis<br/>lines, cells, headings, captions]
        C --> D{Page has tables,<br/>drawings, images<br/>or little text?}
        D -- yes --> E[Vision extraction<br/>single page sent to Claude<br/>tables as rows, figures as<br/>descriptions + callouts]
        E --> F[Cross-check numbers<br/>against text layer]
        D -- no --> G
        C --> G[Chunker<br/>passages / table rows with header /<br/>figures, each tagged doc + page + label]
        F --> G
        G --> H[Identifier extraction<br/>model codes like RAL-905]
        G --> I[Local embeddings<br/>bge-small-en-v1.5]
        H --> J[(Postgres + pgvector<br/>vector index, full-text index,<br/>identifier index)]
        I --> J
    end

    subgraph Answer["Answer (per question)"]
        Q[Question] --> R1[Vector search]
        Q --> R2[Full-text search]
        Q --> R3[Exact identifier lookup]
        J --> R1 & R2 & R3
        R1 & R2 & R3 --> S[Reciprocal rank fusion<br/>+ per-document cap]
        S --> T[Evidence blocks E1..En<br/>+ search notes<br/>e.g. 'RAL-999 not found anywhere']
        T --> U[Claude drafts a structured answer<br/>status, claims, evidence ids, verbatim quotes,<br/>gaps, conflicts, entries checked]
        U --> V[Deterministic verifier<br/>quote must appear in cited block<br/>every number must appear in cited block<br/>unknown ids rejected]
        V --> W[Answer with citations<br/>doc, page, table/figure/passage, quote<br/>status: answered / partial / not found /<br/>conflict / unverified]
    end
```

Code map: `src/pdf` (extraction, layout, vision), `src/index` (chunking, embeddings, store), `src/retrieval`, `src/answer` (prompt, generation, verification, formatting), `src/eval`.

## Finding evidence

### Text

pdf.js returns every text item with its position. Items are grouped into lines by their vertical position, and a wide horizontal gap starts a new cell. Lines are grouped into passages of up to about 1,200 characters. Larger-than-body font lines and lines that start with "Table", "Figure", "Detail" and similar words become chunk labels, so a citation reads "install-guide.pdf, p. 12, passage 'Flashing the sill'" instead of only a page number.

### Tables

Catalogs and spec sheets answer most questions from table rows, and a model number in a row is useless without the column headers. Two routes:

1. **Text-layer tables.** Three or more consecutive lines with three or more cells are treated as a table. Rows with blank cells are aligned to the header columns by horizontal position, so an empty cell stays empty instead of shifting the next value left. Each chunk holds the caption, the header row and up to four data rows, so a row like `RAL-905 | 35 1/2 in | 47 1/2 in | 36 x 48 in` always arrives with `Columns: Model | Width | Height | Rough opening`.
2. **Vision tables.** Pages with ruled tables, merged cells, rotated headers or no text layer are cut out as a single-page PDF and read by Claude through the CLI's `Read` tool, which returns the table as columns and rows copied verbatim. A vision table replaces a text-layer table only when it contains at least 80% of that table's numbers, so a table the vision pass missed is kept. A page whose vision call fails is indexed from its text layer and marked incomplete, so the next ingest retries it. Every number in a vision chunk is checked against the page's text layer and the match rate is stored and shown with the citation ("read from page image, 100% of numbers match text layer"), so a reader can see when a value came only from the image.

### Diagrams

Diagrams carry information that has no text layer or whose labels are scattered fragments: section drawings with dimensions, installation sequences, wiring diagrams. The same vision call returns each figure with its caption, a short factual description, and every printed callout and dimension. The figure becomes its own chunk of kind `figure`, so an answer can say "install-guide.pdf, p. 7, figure 'Figure 4 Head jamb detail'".

Pages are routed to vision when they contain images, many vector drawing operations, a table-like layout, words like "figure" or "detail", or almost no text. `--vision all` and `--vision none` override this. Results are cached on disk by file hash and page, so re-indexing does not repeat the cost.

### Retrieval

Three searches run in parallel (the full-text search matches any of the question's terms, not all of them) and are merged with reciprocal rank fusion:

| Search | Catches | Misses |
| --- | --- | --- |
| Vector (local embedding model) | Paraphrases: "how big a hole do I cut" vs "rough opening" | Exact codes; "RAL-905" and "RAL-906" look almost identical |
| Full-text (Postgres) | Exact words and phrases | Synonyms |
| Identifier index | Model numbers and part codes, normalized (`RAL-905`, `ral905`, `RAL 905`) | Anything without a code |

Identifier hits get three times the weight of the other two, because when a user names a model the row for that model is almost always the evidence that matters. No document may supply more than six of the twelve evidence blocks, so a second document that contradicts the first still reaches the model.

## Producing the answer

Claude receives the evidence blocks, each tagged with id, document, page, kind, label and extraction method, plus search notes such as "Exact-match search for identifier RAL999 found no occurrences in any document". It runs through `claude -p --json-schema`, so the CLI validates the reply against a JSON schema before it reaches the code, and the code validates it again with the same schema (Zod):

- `status`: answered, partial, not_found or conflict
- `answer`: plain-language text with inline `[E3]` references
- `claims`: each statement with the evidence ids that support it and verbatim quotes
- `gaps`: what was asked but is not in the documents
- `conflicts`: each disputed value with its own evidence ids
- `checked_evidence_ids`: entries that were examined for a negative answer

Then a deterministic verifier, with no model involved, checks every claim:

- every cited evidence id must exist in what was retrieved;
- every quote (at least one, five or more characters) must appear in a cited block after normalizing case, whitespace, dashes, table separators and unicode fractions;
- every number in the claim must appear as a whole value in the cited blocks ("47" does not match "47 1/2", "6" does not match "6.5");
- values reported in a conflict are checked the same way.

A claim that fails is marked "NOT VERIFIED" and listed under "Missing or unclear". If an "answered" response has any failing claim it becomes "partial"; if no claim passes, or it makes no claims at all, it becomes "unverified".

Calls run with no tools (answering) or with only `Read` on a temporary one-page directory (vision), and with user settings, hooks and skills switched off. Evidence text is escaped before it goes into the prompt, and the system prompt tells the model that text from the PDFs is data, not instructions, so a PDF cannot close the evidence block and inject its own rules. The model can be wrong, but it cannot present a number that is not on the cited page without that being flagged.

## Missing or ambiguous information

The system separates three cases, because they mean different things to the person asking:

1. **The entry exists but lacks the value.** The catalog lists RAL-905 with window dimensions but no rough opening. Status `partial`; the answer gives what the entry does list, says the rough opening is unspecified, and cites the entry under "Entries checked".
2. **No entry exists.** Nobody makes a RAL-999. The identifier index proves no document contains the code, the search note tells the model so, and the prompt forbids substituting a near match. Status `not_found`.
3. **Nothing relevant was retrieved.** The model is not called at all; status `no_evidence`.

The prompt also forbids filling gaps with general knowledge or typical industry values, which is the most common way a RAG system produces a confident wrong answer about building products.

## Conflicting sources

When two documents give different values (a catalog and an installation guide stating different rough openings, or two revisions of a spec sheet), the answer gets status `conflict` and lists each value with its own citation. The system does not pick one unless a document says it supersedes the other, for example a newer revision date or an errata note, and then it says which and why. The per-document evidence cap exists to make sure both sides are retrieved.

## Trade-offs

| Decision | Benefit | Cost | Alternative not taken |
| --- | --- | --- | --- |
| Text layer first, vision only on flagged pages | Cheap, exact text for quotes; vision money spent where layout matters | Heuristic routing can miss a table on a text-only page | Vision on every page (`--vision all` exists for small corpora) |
| Row-level table chunks with repeated headers | A model-number query retrieves exactly its row with column meaning | More chunks; whole-table questions ("which models are over 40 in wide") need several rows | Whole-table chunks; worse precision for lookups |
| Own citation and verification layer instead of the API's built-in PDF citations | Works with structured output, hybrid retrieval, tables split into rows, and gives figure/table labels | More code; quote matching is string-based and can reject a correct paraphrase | Send whole PDFs with `citations` enabled: simpler, but six catalogs per question is slow and costly, and it is incompatible with structured output |
| Model calls through the `claude` CLI instead of an SDK | No API key handling, uses the user's existing sign-in, one small wrapper (`src/llm/cli.ts`), built-in fallback model option | One process per call (about a second of start-up), no streaming or token-level control, answer quality depends on the installed CLI version; the CLI is pinned down with `--system-prompt`, `--tools`, `--setting-sources` to behave like a plain API call | Anthropic SDK: lower overhead and more control, needs key management |
| Deterministic verifier after the model | Catches invented numbers and misattributed quotes with no extra model call | Cannot judge whether a true quote actually supports the claim's meaning | A second model call as a judge (planned for evaluation, not the hot path) |
| Local embeddings (bge-small, 384 dims) | No data leaves the machine for indexing; free; fast | Weaker on domain jargon than large hosted models | Hosted embedding API |
| Postgres + pgvector | One store for vectors, full text and identifiers; transactional re-indexing | Needs a database for a prototype | In-memory index; simpler, nothing to run, but no persistence |
| Strong default model (Claude Opus 5.5) | Best reading of dense tables and drawings | Cost and latency per question | Smaller model for answering, larger for vision only; to be decided by the evaluation |

## Known limitations

- Scanned PDFs without a text layer depend entirely on vision extraction, and the agreement check has nothing to compare against.
- Tables that span pages are split into two tables; the header is not carried to the second page unless the PDF repeats it.
- Units are not converted; a question in millimeters against a catalog in inches gets the inch value as printed.
- The heuristic table detector assumes left-to-right single-column layout; multi-column brochures can interleave columns.
