import pg from "pg";
import { EMBED_DIM } from "../config.js";
import type { Chunk } from "../types.js";
import { keywordTerms } from "../text/hebrew-terms.js";
import { toPgVector } from "./embedder.js";

export interface StoredChunk extends Chunk {
  readonly chunkId: number;
}

export interface ScoredChunk {
  readonly chunk: StoredChunk;
  readonly score: number;
}

interface ChunkRow {
  id: string;
  doc: string;
  page: number;
  kind: Chunk["kind"];
  label: string;
  section: string;
  content: string;
  method: Chunk["method"];
  identifiers: string[];
  text_agreement: number | null;
  score: number;
}

const SELECT_COLUMNS = "id, doc, page, kind, label, section, content, method, identifiers, text_agreement";

export class ChunkStore {
  constructor(private readonly pool: pg.Pool) {}

  static connect(url: string, onError: (error: Error) => void = () => undefined): ChunkStore {
    const pool = new pg.Pool({ connectionString: url });
    pool.on("error", onError);
    return new ChunkStore(pool);
  }

  async init(): Promise<void> {
    await this.pool.query("CREATE EXTENSION IF NOT EXISTS vector");
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS documents (
        doc text PRIMARY KEY,
        sha256 text NOT NULL,
        page_count int NOT NULL,
        ingested_at timestamptz NOT NULL DEFAULT now()
      )`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chunks (
        id bigserial PRIMARY KEY,
        doc text NOT NULL REFERENCES documents(doc) ON DELETE CASCADE,
        page int NOT NULL,
        kind text NOT NULL,
        label text NOT NULL,
        section text NOT NULL DEFAULT '',
        content text NOT NULL,
        method text NOT NULL,
        identifiers text[] NOT NULL DEFAULT '{}',
        text_agreement real,
        tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', label || ' ' || content)) STORED,
        embedding vector(${EMBED_DIM}) NOT NULL
      )`);
    await this.pool.query("ALTER TABLE chunks ADD COLUMN IF NOT EXISTS section text NOT NULL DEFAULT ''");
    await this.pool.query("CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops)");
    await this.pool.query("CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING gin (tsv)");
    await this.pool.query("CREATE INDEX IF NOT EXISTS chunks_ids_idx ON chunks USING gin (identifiers)");
  }

  async documentHash(doc: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ sha256: string }>("SELECT sha256 FROM documents WHERE doc = $1", [doc]);
    return rows[0]?.sha256 ?? null;
  }

  async listDocuments(): Promise<string[]> {
    const { rows } = await this.pool.query<{ doc: string }>("SELECT doc FROM documents ORDER BY doc");
    return rows.map((r) => r.doc);
  }

  async deleteDocument(doc: string): Promise<void> {
    await this.pool.query("DELETE FROM documents WHERE doc = $1", [doc]);
  }

  async replaceDocument(
    meta: { doc: string; sha256: string; pageCount: number },
    chunks: readonly Chunk[],
    vectors: readonly number[][],
  ): Promise<void> {
    if (chunks.length !== vectors.length) throw new Error("Chunk and vector counts differ");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM documents WHERE doc = $1", [meta.doc]);
      await client.query("INSERT INTO documents (doc, sha256, page_count) VALUES ($1, $2, $3)", [
        meta.doc,
        meta.sha256,
        meta.pageCount,
      ]);
      for (const [i, c] of chunks.entries()) {
        await client.query(
          `INSERT INTO chunks (doc, page, kind, label, section, content, method, identifiers, text_agreement, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector)`,
          [c.doc, c.page, c.kind, c.label, c.section, c.content, c.method, c.identifiers, c.textAgreement, toPgVector(vectors[i])],
        );
      }
      await client.query("COMMIT");
    } catch (error: unknown) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async vectorSearch(vector: readonly number[], limit: number): Promise<ScoredChunk[]> {
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS}, 1 - (embedding <=> $1::vector) AS score
         FROM chunks ORDER BY embedding <=> $1::vector LIMIT $2`,
      [toPgVector(vector), limit],
    );
    return rows.map(toScored);
  }

  /** Any-term match: Latin words through the english config, Hebrew words with their prefix forms. */
  async keywordSearch(question: string, limit: number): Promise<ScoredChunk[]> {
    const { latin, hebrew } = keywordTerms(question);
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS}, ts_rank_cd(tsv, q) AS score
         FROM chunks,
              to_tsquery('simple', concat_ws(' | ',
                nullif(replace(plainto_tsquery('english', $1)::text, ' & ', ' | '), ''),
                nullif($2, ''))) q
        WHERE tsv @@ q ORDER BY score DESC LIMIT $3`,
      [latin, hebrew.map((t) => `'${t}'`).join(" | "), limit],
    );
    return rows.map(toScored);
  }

  async identifierSearch(identifiers: readonly string[], limit: number): Promise<ScoredChunk[]> {
    if (identifiers.length === 0) return [];
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS},
              cardinality(ARRAY(SELECT unnest(identifiers) INTERSECT SELECT unnest($1::text[])))::real AS score
         FROM chunks WHERE identifiers && $1::text[]
        ORDER BY score DESC, kind = 'table' DESC LIMIT $2`,
      [identifiers, limit],
    );
    return rows.map(toScored);
  }

  /** Parent documents: the full-page chunk of every (doc, page) pair, when the page fits in one chunk. */
  async pageChunks(pages: readonly { doc: string; page: number }[]): Promise<StoredChunk[]> {
    if (pages.length === 0) return [];
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS.split(", ").map((c) => `c.${c}`).join(", ")}, 0::real AS score
         FROM chunks c JOIN unnest($1::text[], $2::int[]) AS p(doc, page) ON c.doc = p.doc AND c.page = p.page
        WHERE c.kind = 'page'`,
      [pages.map((p) => p.doc), pages.map((p) => p.page)],
    );
    return rows.map((r) => toScored(r).chunk);
  }

  async documentSummaries(docs: readonly string[]): Promise<StoredChunk[]> {
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS}, 0::real AS score FROM chunks WHERE doc = ANY($1::text[]) AND kind = 'document_summary' ORDER BY doc`,
      [docs],
    );
    return rows.map((r) => toScored(r).chunk);
  }

  /** All page chunks of the documents; `complete` is false when some page was too long to have one. */
  async documentPages(docs: readonly string[]): Promise<{ complete: boolean; pages: StoredChunk[] }> {
    const [{ rows }, expected] = await Promise.all([
      this.pool.query<ChunkRow>(
        `SELECT ${SELECT_COLUMNS}, 0::real AS score FROM chunks WHERE doc = ANY($1::text[]) AND kind = 'page' ORDER BY doc, page`,
        [docs],
      ),
      this.pool.query<{ total: number }>("SELECT coalesce(sum(page_count), 0)::int AS total FROM documents WHERE doc = ANY($1::text[])", [docs]),
    ]);
    return { complete: rows.length === expected.rows[0].total, pages: rows.map((r) => toScored(r).chunk) };
  }

  /** Page chunks naming a product, whatever its spacing, dots, dashes or quotes (`key` is letters only). */
  async pagesMentioning(key: string, limit: number): Promise<StoredChunk[]> {
    const { rows } = await this.pool.query<ChunkRow>(
      `SELECT ${SELECT_COLUMNS}, 0::real AS score FROM chunks
        WHERE kind = 'page' AND regexp_replace(lower(content), '[^a-z]+', '', 'g') LIKE '%' || $1 || '%'
        ORDER BY doc, page LIMIT $2`,
      [key, limit],
    );
    return rows.map((r) => toScored(r).chunk);
  }

  async presentIdentifiers(identifiers: readonly string[]): Promise<Set<string>> {
    if (identifiers.length === 0) return new Set();
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT q.id FROM unnest($1::text[]) AS q(id)
        WHERE EXISTS (SELECT 1 FROM chunks WHERE identifiers @> ARRAY[q.id])`,
      [identifiers],
    );
    return new Set(rows.map((r) => r.id));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function toScored(row: ChunkRow): ScoredChunk {
  return {
    score: Number(row.score),
    chunk: {
      chunkId: Number(row.id),
      doc: row.doc,
      page: row.page,
      kind: row.kind,
      label: row.label,
      section: row.section,
      content: row.content,
      method: row.method,
      identifiers: row.identifiers,
      textAgreement: row.text_agreement,
    },
  };
}
