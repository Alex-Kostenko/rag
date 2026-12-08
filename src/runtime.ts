import { loadConfig, type Config } from "./config.js";
import { createEmbedder, type Embedder } from "./index/embedder.js";
import { ChunkStore } from "./index/store.js";
import { createReranker, type Reranker } from "./retrieval/rerank.js";
import { errorMessage, log } from "./log.js";

export interface Runtime {
  readonly config: Config;
  readonly store: ChunkStore;
  readonly embedder: Embedder;
  readonly reranker: Reranker | null;
}

export async function withRuntime(fn: (rt: Runtime) => Promise<void>): Promise<void> {
  let store: ChunkStore | null = null;
  try {
    const config = loadConfig();
    store = ChunkStore.connect(config.DATABASE_URL, (error) => log.error(`database connection: ${error.message}`));
    await store.init();
    const embedder = await createEmbedder(config.EMBED_MODEL);
    const reranker = config.RERANK_MODEL ? await createReranker(config.RERANK_MODEL) : null;
    await fn({ config, store, embedder, reranker });
  } catch (error: unknown) {
    log.error(errorMessage(error));
    process.exitCode = 1;
  } finally {
    await store?.close();
  }
}
