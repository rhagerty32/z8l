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
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Apple Intelligence timed out."));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1 });
    });
    if (stdin) child.stdin.write(stdin);
    child.stdin.end();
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
