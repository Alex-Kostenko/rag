import { parseArgs } from "node:util";
import { ingestFile, listPdfs } from "../index/ingest.js";
import { errorMessage, log } from "../log.js";
import type { EnrichMode } from "../pdf/enrich.js";
import { withRuntime } from "../runtime.js";

const MODES: readonly EnrichMode[] = ["auto", "all", "none"];

const { values } = parseArgs({
  options: {
    vision: { type: "string", default: "auto" },
    force: { type: "boolean", default: false },
    dir: { type: "string" },
  },
});

const mode = values.vision as EnrichMode;
if (!MODES.includes(mode)) {
  log.error(`--vision must be one of ${MODES.join(", ")}`);
  process.exit(1);
}

await withRuntime(async ({ config, store, embedder }) => {
  const dir = values.dir ?? config.PDF_DIR;
  const files = await listPdfs(dir);
  if (files.length === 0) throw new Error(`No PDF files found in ${dir}`);
  log.info(`Indexing ${files.length} PDF(s) from ${dir} (vision: ${mode})`);
  let failures = 0;
  for (const file of files) {
    try {
      const summary = await ingestFile(file, { store, embedder, config }, { mode, force: values.force });
      log.out(`${summary.doc}: ${summary.status}, ${summary.chunks} chunks, ${summary.visionPages} vision pages`);
      summary.warnings.forEach((w) => log.warn(`${summary.doc} ${w}`));
    } catch (error: unknown) {
      failures += 1;
      log.error(`${file}: ${errorMessage(error)}`);
    }
  }
  if (failures > 0) throw new Error(`${failures} file(s) failed to index`);
});
