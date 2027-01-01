/**
 * Claude Pro/Max via the official Claude Code CLI.
 * Mirrors T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * `claude -p` for generation, `claude auth login` / `claude auth status --json`
 * for sign-in. z8l never stores Claude credentials.
 */

import { AiProviderError, type AiCompleteMode } from "./types.js";
import { cliEnv, runCli, whichCli, type CliIo, defaultCliIo } from "./cli.js";
import { allowedAiUrl } from "./http.js";
import { extractJsonObject, asRecord, asString } from "./jsonParse.js";
import { redactAiText } from "./redact.js";

const ANSI_ESCAPE = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?]*[ -/]*[@-~])/gu;
const HTTPS_TOKEN = /https:\/\/\S+/gu;
const SIGN_IN_HOSTS = /(?:^|\.)(?:claude\.ai|claude\.com|anthropic\.com)$/i;

export type ClaudeAccount = {
  signedIn: boolean;
  email: string;
};

const DRAFT_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string" },
    body: { type: "string" },
    signOff: { type: "string" },
  },
  required: ["kind", "body", "signOff"],
});

const SUMMARY_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: false,
  properties: { summary: { type: "string" } },
  required: ["summary"],
});

export function findClaude(io: CliIo = defaultCliIo): string | null {
  return whichCli("claude", io);
}

export function extractClaudeSignInUrl(text: string): string | undefined {
  for (const match of text.replace(ANSI_ESCAPE, "").matchAll(HTTPS_TOKEN)) {
    const raw = match[0].replace(/[.,;:!?)>\]"']+$/u, "");
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && SIGN_IN_HOSTS.test(url.hostname)) return raw;
    } catch {
      /* skip */
    }
  }
  return undefined;
}

export async function readClaudeAccount(io: CliIo = defaultCliIo): Promise<ClaudeAccount> {
  const bin = findClaude(io);
  if (!bin) return { signedIn: false, email: "" };
  try {
    const result = await runCli(
      bin,
      ["auth", "status", "--json"],
      { env: cliEnv(io), timeoutMs: 15_000 },
      io,
    );
    const parsed = asRecord(extractJsonObject(result.stdout));
    const loggedIn = parsed?.loggedIn === true;
    return {
      signedIn: loggedIn,
      email: asString(parsed?.email || parsed?.account),
    };
  } catch {
    return { signedIn: false, email: "" };
  }
}

export async function startClaudeLogin(
  onEvent: (event: { url?: string; message: string }) => void,
  io: CliIo = defaultCliIo,
  openUrl: (url: string) => void = () => undefined,
): Promise<ClaudeAccount> {
  const bin = findClaude(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Claude Code isn’t installed.",
      "Install Claude Code, then come back here to sign in.",
    );
  }
  let opened = false;
  const result = await runCli(
    bin,
    ["auth", "login"],
    {
      env: cliEnv(io),
      timeoutMs: 8 * 60_000,
      onStdout(chunk) {
        const url = extractClaudeSignInUrl(chunk);
        if (url && !opened) {
          opened = true;
          onEvent({ url, message: "Opening Claude sign-in…" });
          if (allowedAiUrl(url)) openUrl(url);
        }
      },
      onStderr(chunk) {
        const url = extractClaudeSignInUrl(chunk);
        if (url && !opened) {
          opened = true;
          onEvent({ url, message: "Opening Claude sign-in…" });
          if (allowedAiUrl(url)) openUrl(url);
        }
      },
    },
    io,
  );
  if (result.code !== 0) {
    throw new AiProviderError(
      "session_expired",
      redactAiText(result.stderr.trim() || "Claude sign-in didn’t finish."),
      "Try signing in again.",
    );
  }
  const account = await readClaudeAccount(io);
  if (!account.signedIn) {
    throw new AiProviderError("session_expired", "Claude isn’t signed in yet.", "Finish sign-in, then we’ll continue.");
  }
  return account;
}

export async function completeClaude(input: {
  prompt: string;
  model: string;
  mode: AiCompleteMode;
  io?: CliIo;
}): Promise<string> {
  const io = input.io ?? defaultCliIo;
  const bin = findClaude(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Claude Code isn’t installed.",
      "Install Claude Code from Settings › AI, then try again.",
    );
  }
  const schema = input.mode === "summary" ? SUMMARY_SCHEMA : DRAFT_SCHEMA;
  const result = await runCli(
    bin,
    [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      schema,
      "--model",
      input.model,
      "--tools",
      "",
      "--disable-slash-commands",
      "--permission-mode",
      "dontAsk",
    ],
    {
      env: cliEnv(io),
      stdin: input.prompt,
      timeoutMs: input.mode === "suggest" ? 20_000 : 90_000,
    },
    io,
  );
  if (result.code !== 0) {
    const err = redactAiText((result.stderr || result.stdout).trim());
    if (/not logged in|unauthorized|sign in/i.test(err)) {
      throw new AiProviderError(
        "session_expired",
        "Claude Code isn’t signed in.",
        "Sign in with your Claude plan to keep using it.",
      );
    }
    throw new AiProviderError("unknown", err || "Claude didn’t finish.", "Try again in a moment.");
  }
  const parsed = asRecord(extractJsonObject(result.stdout));
  const resultText = asString(parsed?.result) || asString(parsed?.body) || result.stdout;
  const inner = extractJsonObject(resultText) ?? parsed;
  if (!inner) throw new AiProviderError("unknown", "Claude returned an empty reply.", "Try again in a moment.");
  return JSON.stringify(inner);
}
