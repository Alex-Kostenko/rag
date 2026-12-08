import { z } from "zod";
import type { CliSettings } from "./llm/cli.js";

const EnvSchema = z.object({
  DATABASE_URL: z.string().default("postgres://postgres:postgres@127.0.0.1:5544/pdfqa"),
  PDF_DIR: z.string().default("pdfs"),
  CACHE_DIR: z.string().default(".cache"),
  RESULTS_DIR: z.string().default("results"),
  CLAUDE_BIN: z.string().default("claude"),
  CLAUDE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(600000),
  FALLBACK_MODEL: z.string().default(""),
  QA_MODEL: z.string().default("claude-opus-5-5"),
  ENRICH_MODEL: z.string().default("claude-opus-5-5"),
  QA_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
  ENRICH_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  EMBED_MODEL: z.string().default("Xenova/multilingual-e5-small"),
  /** Cross-encoder that reorders the candidates; empty string disables reranking. */
  RERANK_MODEL: z.string().default("Xenova/bge-reranker-base"),
  /** Candidates taken from the fused hybrid search and handed to the reranker. */
  CANDIDATES: z.coerce.number().int().min(1).max(100).default(25),
  /** Evidence blocks passed to the LLM. */
  TOP_K: z.coerce.number().int().min(1).max(50).default(10),
  MAX_PER_DOC: z.coerce.number().int().min(1).max(50).default(6),
  /** Counting / "list all" questions: send every page of the named document when it is at most this long (about 20k tokens). */
  AGG_MAX_DOC_CHARS: z.coerce.number().int().min(0).default(48000),
});

export type Config = Readonly<z.infer<typeof EnvSchema>>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  return Object.freeze(parsed.data);
}

export const EMBED_DIM = 384;
export const INDEX_VERSION = 3;
export const PASSAGE_MAX_CHARS = 1200;
export const TABLE_ROWS_PER_CHUNK = 4;
export const PAGE_CHUNK_MAX_CHARS = 6000;
export const RRF_K = 60;
export const SEARCH_POOL = 40;

export function cliSettings(config: Config): CliSettings {
  return { bin: config.CLAUDE_BIN, timeoutMs: config.CLAUDE_TIMEOUT_MS, fallbackModel: config.FALLBACK_MODEL };
}
