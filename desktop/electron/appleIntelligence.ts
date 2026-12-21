import { spawn } from "node:child_process";
import fs from "node:fs";
import { helperBinary } from "./config.js";

export type DraftStatus = {
  available: boolean;
  help: string;
};

export type DraftReplyResult = {
  kind: string;
  body: string;
  signOff: string;
};

export type GeneratedSummary = {
  summary: string;
};

/** The helper binary is missing, or this Mac cannot run Apple Intelligence. */
export class AppleIntelligenceUnavailableError extends Error {}

/** Exit code the Swift helper uses when the on-device model is unavailable. */
const UNAVAILABLE_EXIT_CODE = 2;

function helperPath(): string {
  return helperBinary("z8l-reply-draft");
}

function runHelper(args: string[], stdin?: string, timeoutMs = 12_000): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const bin = helperPath();
    if (!fs.existsSync(bin)) {
      reject(new Error("missing"));
      return;
    }
    const child = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      settle(() => reject(new Error("Apple Intelligence timed out.")));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    // A helper that exits early closes stdin; writing to it raises EPIPE on
    // the stream, which is an uncaught exception in main if unhandled. The
    // close/error handlers below report the real outcome.
    child.stdin.on("error", () => undefined);
    child.stdout.on("error", () => undefined);
    child.stderr.on("error", () => undefined);
    child.on("error", (error) => settle(() => reject(error)));
    child.on("close", (code) => settle(() => resolve({ stdout, stderr, code: code ?? 1 })));
    try {
      if (stdin) child.stdin.write(stdin);
      child.stdin.end();
    } catch {
      /* stdin already gone; close handler settles */
    }
  });
}

const missing: DraftStatus = {
  available: false,
  help: "Apple Intelligence isn’t available. Build the reply helper with `npm run build:reply-draft` (needs Xcode on this Mac).",
};

export async function draftStatus(): Promise<DraftStatus> {
  try {
    const result = await runHelper(["--status"], undefined, 8_000);
    const parsed = JSON.parse(result.stdout.trim()) as DraftStatus;
    if (typeof parsed.available === "boolean" && typeof parsed.help === "string") {
      return parsed;
    }
    return missing;
  } catch {
    return missing;
  }
}

export async function generateDraftReply(prompt: string): Promise<DraftReplyResult> {
  const result = await runHelper([], JSON.stringify({ prompt }), 60_000);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || "Apple Intelligence failed.");
  }
  const parsed = JSON.parse(result.stdout.trim()) as Partial<DraftReplyResult>;
  if (!parsed.body) {
    throw new Error("Apple Intelligence returned an empty draft.");
  }
  return {
    kind: parsed.kind ?? "followup",
    body: parsed.body,
    signOff: parsed.signOff ?? "",
  };
}

/**
 * Summarize a thread or one long email with the same helper binary, in its
 * --summarize mode. Throws AppleIntelligenceUnavailableError when the helper
 * is missing or the Mac cannot run Apple Intelligence, so callers can show a
 * typed unavailable state instead of an error.
 */
export async function generateSummary(prompt: string): Promise<GeneratedSummary> {
  let result: { stdout: string; stderr: string; code: number };
  try {
    result = await runHelper(["--summarize"], JSON.stringify({ prompt }), 60_000);
  } catch (error) {
    if (error instanceof Error && error.message === "missing") {
      throw new AppleIntelligenceUnavailableError(missing.help);
    }
    throw error;
  }
  if (result.code === UNAVAILABLE_EXIT_CODE) {
    throw new AppleIntelligenceUnavailableError(
      result.stderr.trim() || "Apple Intelligence isn’t available on this Mac.",
    );
  }
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || "Apple Intelligence failed.");
  }
  const parsed = JSON.parse(result.stdout.trim()) as Partial<GeneratedSummary>;
  if (!parsed.summary?.trim()) {
    throw new Error("Apple Intelligence returned an empty summary.");
  }
  return { summary: parsed.summary.trim() };
}
