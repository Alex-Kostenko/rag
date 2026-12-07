import { loadConfig, type Config } from "./config.js";
import { createEmbedder, type Embedder } from "./index/embedder.js";
import { ChunkStore } from "./index/store.js";
import { errorMessage, log } from "./log.js";

export interface Runtime {
  readonly config: Config;
  readonly store: ChunkStore;
  readonly embedder: Embedder;
}

export async function withRuntime(fn: (rt: Runtime) => Promise<void>): Promise<void> {
  let store: ChunkStore | null = null;
  try {
    const config = loadConfig();
    store = ChunkStore.connect(config.DATABASE_URL, (error) => log.error(`database connection: ${error.message}`));
    await store.init();
    const embedder = await createEmbedder(config.EMBED_MODEL);
    await fn({ config, store, embedder });
  } catch (error: unknown) {
    log.error(errorMessage(error));
    process.exitCode = 1;
  } finally {
    await store?.close();
  }
}
