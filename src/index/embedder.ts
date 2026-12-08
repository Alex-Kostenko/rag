import { pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBED_DIM } from "../config.js";

export interface Embedder {
  embedPassages(texts: readonly string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

const BATCH_SIZE = 16;

interface ModelProfile {
  readonly pooling: "cls" | "mean";
  readonly query: string;
  readonly passage: string;
}

const BGE: ModelProfile = { pooling: "cls", query: "Represent this sentence for searching relevant passages: ", passage: "" };
const E5: ModelProfile = { pooling: "mean", query: "query: ", passage: "passage: " };

export const profileFor = (model: string): ModelProfile => (/e5/i.test(model) ? E5 : BGE);

export async function createEmbedder(model: string): Promise<Embedder> {
  const profile = profileFor(model);
  const extractor = (await pipeline("feature-extraction", model, { dtype: "fp32" })) as FeatureExtractionPipeline;

  async function embedBatch(texts: readonly string[]): Promise<number[][]> {
    const output = await extractor([...texts], { pooling: profile.pooling, normalize: true });
    const vectors = output.tolist() as number[][];
    const bad = vectors.find((v) => v.length !== EMBED_DIM);
    if (bad) throw new Error(`Embedding model returned ${bad.length} dimensions, expected ${EMBED_DIM}`);
    return vectors;
  }

  return {
    async embedPassages(texts) {
      const batches = Array.from({ length: Math.ceil(texts.length / BATCH_SIZE) }, (_, i) =>
        texts.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE),
      );
      const results: number[][] = [];
      for (const batch of batches) results.push(...(await embedBatch(batch.map((t) => profile.passage + t))));
      return results;
    },
    async embedQuery(text) {
      const [vector] = await embedBatch([profile.query + text]);
      return vector;
    },
  };
}

export function toPgVector(vector: readonly number[]): string {
  return `[${vector.join(",")}]`;
}
