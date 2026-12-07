import { spawn } from "node:child_process";
import { z } from "zod";

export class LlmError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "LlmError";
  }
}

export interface CliSettings {
  readonly bin: string;
  readonly timeoutMs: number;
  readonly fallbackModel: string;
}

export interface CliRequest<T> {
  readonly settings: CliSettings;
  readonly model: string;
  readonly effort: string;
  readonly system: string;
  readonly prompt: string;
  readonly schema: z.ZodType<T>;
  readonly readableDir?: string;
}

interface CliEnvelope {
  readonly is_error?: boolean;
  readonly subtype?: string;
  readonly stop_reason?: string | null;
  readonly terminal_reason?: string | null;
  readonly result?: string;
  readonly structured_output?: unknown;
}

export function jsonSchemaFor(schema: z.ZodType): string {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return JSON.stringify(rest);
}

export function buildArgs<T>(req: CliRequest<T>): string[] {
  const reads = req.readableDir !== undefined;
  return [
    "-p",
    "--output-format", "json",
    "--json-schema", jsonSchemaFor(req.schema),
    "--model", req.model,
    "--effort", req.effort,
    "--system-prompt", req.system,
    "--tools", reads ? "Read" : "",
    ...(reads ? ["--allowedTools", "Read", "--add-dir", req.readableDir as string] : []),
    "--permission-mode", "dontAsk",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--setting-sources", "",
    ...(req.settings.fallbackModel ? ["--fallback-model", req.settings.fallbackModel] : []),
  ];
}

export function parseEnvelope<T>(stdout: string, schema: z.ZodType<T>): T {
  let envelope: CliEnvelope;
  try {
    envelope = JSON.parse(stdout) as CliEnvelope;
  } catch (error: unknown) {
    throw new LlmError("claude CLI returned output that is not JSON", error);
  }
  if (envelope.is_error) {
    throw new LlmError(`claude CLI reported an error: ${envelope.result ?? envelope.subtype ?? "unknown"}`);
  }
  if (envelope.stop_reason === "refusal" || envelope.terminal_reason === "refusal") {
    throw new LlmError("The model declined this request");
  }
  if (envelope.structured_output === undefined) {
    throw new LlmError(`claude CLI returned no structured output (${envelope.subtype ?? envelope.terminal_reason ?? "unknown"})`);
  }
  const parsed = schema.safeParse(envelope.structured_output);
  if (!parsed.success) {
    throw new LlmError(`Structured output failed validation: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  }
  return parsed.data;
}

export function runClaude<T>(req: CliRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const child = spawn(req.settings.bin, buildArgs(req), { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new LlmError(`claude CLI timed out after ${req.settings.timeoutMs} ms`));
    }, req.settings.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const hint =
        error.code === "ENOENT"
          ? `claude CLI not found (looked for "${req.settings.bin}"). Install Claude Code and sign in by running \`claude\`, or set CLAUDE_BIN.`
          : error.message;
      reject(new LlmError(hint, error));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8").trim();
      const stderr = Buffer.concat(err).toString("utf8").trim();
      if (stdout.length === 0) {
        reject(new LlmError(`claude CLI exited with code ${code}${stderr ? `: ${stderr.slice(0, 500)}` : ""}`));
        return;
      }
      try {
        resolve(parseEnvelope(stdout, req.schema));
      } catch (error: unknown) {
        reject(error);
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(req.prompt);
  });
}
