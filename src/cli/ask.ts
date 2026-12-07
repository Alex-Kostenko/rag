import { parseArgs } from "node:util";
import { formatAnswer } from "../answer/format.js";
import { ask } from "../answer/generate.js";
import { log } from "../log.js";
import { withRuntime } from "../runtime.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: "boolean", default: false },
    evidence: { type: "boolean", default: false },
  },
});

const question = positionals.join(" ");
if (!question.trim()) {
  log.error('Usage: npm run ask -- [--json] [--evidence] "your question"');
  process.exit(1);
}

await withRuntime(async (rt) => {
  const result = await ask(question, rt);
  if (values.json) {
    log.out(JSON.stringify(values.evidence ? result : result.answer, null, 2));
    return;
  }
  log.out(formatAnswer(result.answer));
  if (values.evidence) {
    log.out("\nRetrieved evidence:");
    result.evidence.forEach((e) => log.out(`- ${e.id} ${e.doc} p. ${e.page} ${e.kind} "${e.label}" score=${e.score}`));
  }
});
