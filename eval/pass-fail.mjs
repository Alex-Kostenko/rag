// Per-question PASS/FAIL view of an eval run.
// Usage: node eval/pass-fail.mjs [results/qa30/eval-results.json]
// A question passes when the status matches, every expected string is in the answer,
// and every expected source page is cited.
import { readFileSync } from "node:fs";

const path = process.argv[2] ?? "results/qa30/eval-results.json";
const { scores } = JSON.parse(readFileSync(path, "utf8"));

const rows = scores.map((s) => {
  const problems = [];
  if (!s.statusCorrect) problems.push(`status ${s.actualStatus} (expected ${s.expectedStatus})`);
  if (s.contentHit !== null && s.contentHit < 1) problems.push(`content ${Math.round(s.contentHit * 100)}%`);
  if (s.sourceRecall !== null && s.sourceRecall < 1) problems.push(`sources ${Math.round(s.sourceRecall * 100)}%`);
  return { id: s.id, pass: problems.length === 0, problems };
});

for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id}${r.pass ? "" : "  - " + r.problems.join(", ")}`);
const passed = rows.filter((r) => r.pass).length;
console.log(`\n${passed}/${rows.length} passed`);
process.exitCode = passed === rows.length ? 0 : 1;
