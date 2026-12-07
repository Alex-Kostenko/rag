import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { buildArgs, jsonSchemaFor, LlmError, parseEnvelope, runClaude, type CliRequest, type CliSettings } from "../src/llm/cli.js";

const Schema = z.object({ status: z.string() });

async function stub(body: string): Promise<CliSettings> {
  const dir = await mkdtemp(join(tmpdir(), "stub-claude-"));
  const bin = join(dir, "claude");
  await writeFile(bin, `#!/usr/bin/env node\n${body}`);
  await chmod(bin, 0o755);
  return { bin, timeoutMs: 5000, fallbackModel: "" };
}

const request = (settings: CliSettings, extra: Partial<CliRequest<{ status: string }>> = {}): CliRequest<{ status: string }> => ({
  settings, model: "m", effort: "high", system: "sys", prompt: "hello", schema: Schema, ...extra,
});

describe("claude CLI wrapper", () => {
  it("builds a locked-down invocation without tools by default", () => {
    const args = buildArgs(request({ bin: "claude", timeoutMs: 1, fallbackModel: "" }));
    assert.deepEqual(args.slice(0, 3), ["-p", "--output-format", "json"]);
    assert.equal(args[args.indexOf("--tools") + 1], "");
    assert.equal(args[args.indexOf("--setting-sources") + 1], "");
    assert.ok(args.includes("--no-session-persistence"));
    assert.ok(!args.includes("--add-dir"));
    assert.ok(!args.includes("--fallback-model"));
  });

  it("allows only the Read tool on one directory for vision calls and passes the fallback model", () => {
    const args = buildArgs(request({ bin: "claude", timeoutMs: 1, fallbackModel: "sonnet" }, { readableDir: "/tmp/x" }));
    assert.equal(args[args.indexOf("--tools") + 1], "Read");
    assert.equal(args[args.indexOf("--add-dir") + 1], "/tmp/x");
    assert.equal(args[args.indexOf("--fallback-model") + 1], "sonnet");
  });

  it("produces a plain JSON schema", () => {
    const schema = JSON.parse(jsonSchemaFor(Schema)) as Record<string, unknown>;
    assert.equal(schema.type, "object");
    assert.equal("$schema" in schema, false);
  });

  it("parses structured output and rejects errors, refusals and invalid shapes", () => {
    assert.deepEqual(parseEnvelope(JSON.stringify({ structured_output: { status: "ok" } }), Schema), { status: "ok" });
    assert.throws(() => parseEnvelope("not json", Schema), /not JSON/);
    assert.throws(() => parseEnvelope(JSON.stringify({ is_error: true, result: "Not logged in" }), Schema), /Not logged in/);
    assert.throws(() => parseEnvelope(JSON.stringify({ stop_reason: "refusal" }), Schema), /declined/);
    assert.throws(() => parseEnvelope(JSON.stringify({ subtype: "error_max_turns" }), Schema), /no structured output/);
    assert.throws(() => parseEnvelope(JSON.stringify({ structured_output: { status: 1 } }), Schema), LlmError);
  });

  it("runs the binary, sends the prompt on stdin and returns parsed output", async () => {
    const settings = await stub(`
      let input = "";
      process.stdin.on("data", (c) => (input += c));
      process.stdin.on("end", () => process.stdout.write(JSON.stringify({ structured_output: { status: input } })));
    `);
    assert.deepEqual(await runClaude(request(settings)), { status: "hello" });
  });

  it("reports a missing binary, a crash and a timeout clearly", async () => {
    await assert.rejects(runClaude(request({ bin: "/nonexistent/claude", timeoutMs: 1000, fallbackModel: "" })), /claude CLI not found/);
    const crash = await stub(`process.stderr.write("boom"); process.exit(3);`);
    await assert.rejects(runClaude(request(crash)), /code 3: boom/);
    const slow = await stub(`setTimeout(() => {}, 10000);`);
    await assert.rejects(runClaude(request({ ...slow, timeoutMs: 300 })), /timed out/);
  });
});
