/**
 * Cursor subscription via the official Cursor Agent CLI (`cursor-agent`).
 * T3 Code drives Cursor through the official @cursor/sdk; z8l uses the
 * CLI instead so we don't pull that SDK into the app bundle.
 */

import { AiProviderError, type AiCompleteMode } from "./types.js";
import { cliEnv, runCli, whichCli, type CliIo, defaultCliIo } from "./cli.js";
import { extractJsonObject, asRecord, asString } from "./jsonParse.js";
import { redactAiText } from "./redact.js";

export type CursorAccount = {
  signedIn: boolean;
  account: string;
};

export function findCursorAgent(io: CliIo = defaultCliIo): string | null {
  return whichCli("cursor-agent", io) ?? whichCli("agent", io);
}

export async function readCursorAccount(io: CliIo = defaultCliIo): Promise<CursorAccount> {
  const bin = findCursorAgent(io);
  if (!bin) return { signedIn: false, account: "" };
  try {
    const result = await runCli(bin, ["status"], { env: cliEnv(io), timeoutMs: 12_000 }, io);
    const text = `${result.stdout}\n${result.stderr}`;
    const signedIn = result.code === 0 && !/not (logged|signed) in|unauthenticated/i.test(text);
    return { signedIn, account: "" };
  } catch {
    return { signedIn: false, account: "" };
  }
}

export async function startCursorLogin(
  onEvent: (event: { message: string }) => void,
  io: CliIo = defaultCliIo,
): Promise<CursorAccount> {
  const bin = findCursorAgent(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Cursor Agent CLI isn’t installed.",
      "Install Cursor, then enable the Agent CLI and come back here.",
    );
  }
  onEvent({ message: "Opening Cursor sign-in…" });
  const result = await runCli(
    bin,
    ["login"],
    { env: cliEnv(io), timeoutMs: 8 * 60_000 },
    io,
  );
  if (result.code !== 0) {
    throw new AiProviderError(
      "session_expired",
      redactAiText(result.stderr.trim() || "Cursor sign-in didn’t finish."),
      "Finish sign-in in Cursor, then try again.",
    );
  }
  const account = await readCursorAccount(io);
  if (!account.signedIn) {
    throw new AiProviderError("session_expired", "Cursor isn’t signed in yet.", "Finish sign-in, then we’ll continue.");
  }
  return account;
}

export async function completeCursor(input: {
  prompt: string;
  model: string;
  mode: AiCompleteMode;
  io?: CliIo;
}): Promise<string> {
  const io = input.io ?? defaultCliIo;
  const bin = findCursorAgent(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Cursor Agent CLI isn’t installed.",
      "Install Cursor from Settings › AI, then try again.",
    );
  }
  const instruction =
    input.mode === "summary"
      ? `${input.prompt}\n\nReply with JSON only: {"summary": string}.`
      : `${input.prompt}\n\nReply with JSON only: {"kind": string, "body": string, "signOff": string}.`;
  const args = ["-p", "--force", "--output-format", "text"];
  if (input.model && input.model !== "auto") args.push("--model", input.model);
  args.push(instruction);
  const result = await runCli(
    bin,
    args,
    { env: cliEnv(io), timeoutMs: input.mode === "suggest" ? 20_000 : 90_000 },
    io,
  );
  if (result.code !== 0) {
    const err = redactAiText((result.stderr || result.stdout).trim());
    if (/not (logged|signed) in|unauthenticated/i.test(err)) {
      throw new AiProviderError(
        "session_expired",
        "Cursor isn’t signed in.",
        "Sign in with your Cursor plan to keep using it.",
      );
    }
    throw new AiProviderError("unknown", err || "Cursor didn’t finish.", "Try again in a moment.");
  }
  const parsed = extractJsonObject(result.stdout);
  const row = asRecord(parsed);
  if (row) return JSON.stringify(row);
  const body = asString(result.stdout).trim();
  if (!body) throw new AiProviderError("unknown", "Cursor returned an empty reply.", "Try again in a moment.");
  return JSON.stringify({ kind: "followup", body, signOff: "", summary: body });
}
