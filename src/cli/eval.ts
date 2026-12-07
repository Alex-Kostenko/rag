import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { formatAnswer } from "../answer/format.js";
import { ask } from "../answer/generate.js";
import type { FinalAnswer } from "../answer/schema.js";
import { GoldSetSchema, scoreItem, summarize, type GoldItem, type ItemScore, type Summary } from "../eval/metrics.js";
import { errorMessage, log } from "../log.js";
import { withRuntime } from "../runtime.js";

const { values } = parseArgs({
  options: {
    questions: { type: "string", default: "eval/questions.json" },
    only: { type: "string" },
  },
});

async function loadGold(path: string): Promise<GoldItem[]> {
  const raw = await readFile(path, "utf8").catch(() => {
    throw new Error(`Gold set ${path} not found. Copy eval/questions.template.json to ${path} and fill it in.`);
  });
  const json = (() => {
    try {
      return JSON.parse(raw) as unknown;
    } catch (error: unknown) {
      throw new Error(`Gold set ${path} is not valid JSON: ${errorMessage(error)}`);
    }
  })();
  const parsed = GoldSetSchema.safeParse(json);
  if (!parsed.success) throw new Error(`Invalid gold set ${path}: ${parsed.error.issues[0]?.message}`);
  return values.only ? parsed.data.filter((g) => g.id === values.only) : parsed.data;
}

function pct(v: number | null): string {
  return v === null ? "n/a" : `${Math.round(v * 100)}%`;
}

function reportMarkdown(summary: Summary, scores: readonly ItemScore[], errors: readonly string[]): string {
  const rows = scores.map(
    (s) =>
      `| ${s.id} | ${s.expectedStatus} | ${s.actualStatus} | ${s.statusCorrect ? "yes" : "no"} | ${pct(s.sourceRecall)} | ${pct(s.sourcePrecision)} | ${pct(s.contentHit)} | ${pct(s.claimSupport)} |`,
  );
  return [
    "# Evaluation report",
    "",
    `Items: ${summary.items}`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Status accuracy | ${pct(summary.statusAccuracy)} |`,
    `| Source page recall | ${pct(summary.sourceRecall)} |`,
    `| Source page precision | ${pct(summary.sourcePrecision)} |`,
    `| Expected content present | ${pct(summary.contentHit)} |`,
    `| Claims passing citation check | ${pct(summary.claimSupport)} |`,
    `| Abstention recall (unanswerable) | ${pct(summary.abstentionRecall)} |`,
    `| False abstention rate (answerable) | ${pct(summary.falseAbstentionRate)} |`,
    "",
    "| Id | Expected | Actual | Status ok | Recall | Precision | Content | Claims ok |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    ...(errors.length ? ["", "## Errors", ...errors.map((e) => `- ${e}`)] : []),
  ].join("\n");
}

await withRuntime(async (rt) => {
  const gold = await loadGold(values.questions);
  const outputs: { id: string; answer: FinalAnswer }[] = [];
  const errors: string[] = [];
  for (const item of gold) {
    log.info(`[${item.id}] ${item.question}`);
    try {
      outputs.push({ id: item.id, answer: (await ask(item.question, rt)).answer });
    } catch (error: unknown) {
      errors.push(`${item.id}: ${errorMessage(error)}`);
    }
  }
  const scores = outputs.map((o) => scoreItem(gold.find((g) => g.id === o.id)!, o.answer));
  const summary = summarize(scores);
  await mkdir(rt.config.RESULTS_DIR, { recursive: true });
  const answersMd = outputs.map((o) => `## ${o.id}\n\n\`\`\`text\n${formatAnswer(o.answer)}\n\`\`\``).join("\n\n");
  await writeFile(join(rt.config.RESULTS_DIR, "answers.md"), `# Sample answers\n\n${answersMd}\n`);
  await writeFile(join(rt.config.RESULTS_DIR, "eval-report.md"), `${reportMarkdown(summary, scores, errors)}\n`);
  await writeFile(join(rt.config.RESULTS_DIR, "eval-results.json"), JSON.stringify({ summary, scores, outputs }, null, 2));
  log.out(reportMarkdown(summary, scores, errors));
  if (errors.length > 0) process.exitCode = 1;
});
