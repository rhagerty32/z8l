/**
 * ChatGPT / Codex subscription via the official Codex CLI.
 * Mirrors T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * `codex exec` for generation, `codex app-server` account/login for sign-in.
 * The CLI owns ~/.codex/auth.json — z8l never stores ChatGPT tokens.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiProviderError, type AiCompleteMode } from "./types.js";
import { cliEnv, runCli, spawnCli, whichCli, type CliIo, defaultCliIo } from "./cli.js";
import { attachJsonRpc } from "./jsonrpc.js";
import { allowedAiUrl } from "./http.js";
import { extractJsonObject, asRecord, asString } from "./jsonParse.js";
import { redactAiText } from "./redact.js";

export type CodexAccount = {
  signedIn: boolean;
  email: string;
  plan: string;
};

const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string" },
    body: { type: "string" },
    signOff: { type: "string" },
  },
  required: ["kind", "body", "signOff"],
};

const SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { summary: { type: "string" } },
  required: ["summary"],
};

export function findCodex(io: CliIo = defaultCliIo): string | null {
  return whichCli("codex", io);
}

async function withAppServer<T>(
  io: CliIo,
  fn: (client: ReturnType<typeof attachJsonRpc>) => Promise<T>,
): Promise<T> {
  const bin = findCodex(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Codex isn’t installed.",
      "Install Codex, then come back here to sign in.",
    );
  }
  const child = spawnCli(bin, ["app-server"], cliEnv(io));
  const client = attachJsonRpc(child, 45_000);
  try {
    await client.request("initialize", {
      clientInfo: { name: "z8l", title: "z8l", version: "0" },
      capabilities: { experimentalApi: true },
    });
    client.notify("initialized", undefined);
    return await fn(client);
  } finally {
    client.close();
  }
}

export async function readCodexAccount(io: CliIo = defaultCliIo): Promise<CodexAccount> {
  const bin = findCodex(io);
  if (!bin) return { signedIn: false, email: "", plan: "" };
  try {
    return await withAppServer(io, async (client) => {
      const raw = asRecord(await client.request("account/read", { refreshToken: false }));
      const account = asRecord(raw?.account);
      if (!account) return { signedIn: false, email: "", plan: "" };
      return {
        signedIn: true,
        email: asString(account.email),
        plan: asString(account.planType),
      };
    });
  } catch {
    return { signedIn: false, email: "", plan: "" };
  }
}

export async function startCodexLogin(
  onEvent: (event: { url?: string; message: string }) => void,
  io: CliIo = defaultCliIo,
  openUrl: (url: string) => void = () => undefined,
): Promise<CodexAccount> {
  return withAppServer(io, async (client) => {
    const done = new Promise<void>((resolve, reject) => {
      client.onNotification("account/login/completed", (params) => {
        const row = asRecord(params);
        if (!row) return;
        if (row.success === true) resolve();
        else reject(new Error(asString(row.error) || "Sign-in didn’t finish."));
      });
    });
    const started = asRecord(await client.request("account/login/start", { type: "chatgpt" }));
    const url = asString(started?.authUrl);
    if (url && allowedAiUrl(url)) {
      onEvent({ url, message: "Opening ChatGPT sign-in…" });
      openUrl(url);
    } else if (url) {
      onEvent({ message: "Codex returned a sign-in link. Finish in the Codex window." });
    } else {
      onEvent({ message: "Waiting for ChatGPT sign-in…" });
    }
    await done;
    const raw = asRecord(await client.request("account/read", { refreshToken: false }));
    const account = asRecord(raw?.account);
    if (!account) {
      throw new AiProviderError(
        "session_expired",
        "Codex didn’t report a signed-in account.",
        "Sign in again.",
      );
    }
    return { signedIn: true, email: asString(account.email), plan: asString(account.planType) };
  });
}

export async function logoutCodex(io: CliIo = defaultCliIo): Promise<void> {
  await withAppServer(io, async (client) => {
    await client.request("account/logout", undefined);
  });
}

export async function completeCodex(input: {
  prompt: string;
  model: string;
  mode: AiCompleteMode;
  io?: CliIo;
}): Promise<string> {
  const io = input.io ?? defaultCliIo;
  const bin = findCodex(io);
  if (!bin) {
    throw new AiProviderError(
      "cli_missing",
      "Codex isn’t installed.",
      "Install Codex from Settings › AI, then try again.",
    );
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-codex-"));
  const schemaPath = path.join(dir, "schema.json");
  const outPath = path.join(dir, "out.txt");
  fs.writeFileSync(schemaPath, JSON.stringify(input.mode === "summary" ? SUMMARY_SCHEMA : DRAFT_SCHEMA));
  const args = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "-s",
    "read-only",
    "--config",
    "features.connectors=false",
    "--config",
    "features.plugins=false",
    "--config",
    "features.apps=false",
    "--output-schema",
    schemaPath,
    "--output-last-message",
    outPath,
  ];
  if (input.model) args.push("--model", input.model);
  args.push(input.prompt);
  try {
    const result = await runCli(
      bin,
      args,
      { env: cliEnv(io), timeoutMs: input.mode === "suggest" ? 20_000 : 90_000, cwd: dir },
      io,
    );
    if (result.code !== 0) {
      const err = redactAiText((result.stderr || result.stdout).trim());
      if (/not logged in|sign in|auth/i.test(err)) {
        throw new AiProviderError(
          "session_expired",
          "Codex isn’t signed in.",
          "Sign in with your ChatGPT plan to keep using it.",
        );
      }
      throw new AiProviderError("unknown", err || "Codex didn’t finish.", "Try again in a moment.");
    }
    const fromFile = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8").trim() : "";
    const parsed = extractJsonObject(fromFile || result.stdout);
    if (!parsed) throw new AiProviderError("unknown", "Codex returned an empty reply.", "Try again in a moment.");
    return JSON.stringify(parsed);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
