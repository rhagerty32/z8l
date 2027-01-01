import { draftStatus as appleDraftStatus } from "../appleIntelligence.js";
import { ENV_KEY_VARS, type AiDetection, type AiCliDetection, type AiEnvKeyDetection, type AiKeyKind } from "./types.js";
import { cliEnv, installCommand, type CliIo, defaultCliIo } from "./cli.js";
import { findCodex, readCodexAccount } from "./codexCli.js";
import { findClaude, readClaudeAccount } from "./claudeCli.js";
import { findCursorAgent, readCursorAccount } from "./cursorCli.js";

function envValue(name: string, env: NodeJS.ProcessEnv): string {
  const direct = env[name]?.trim();
  if (direct) return direct;
  const match = Object.entries(env).find(([key]) => key.toUpperCase() === name);
  return match?.[1]?.trim() ?? "";
}

export async function detectAi(
  io: CliIo = defaultCliIo,
  apple = appleDraftStatus,
): Promise<AiDetection> {
  const env = cliEnv(io);
  const [codexBin, claudeBin, cursorBin, appleStatus] = [
    findCodex(io),
    findClaude(io),
    findCursorAgent(io),
    await apple(),
  ];
  const [codex, claude, cursor] = await Promise.all([
    codexBin ? readCodexAccount(io) : Promise.resolve({ signedIn: false, email: "", plan: "" }),
    claudeBin ? readClaudeAccount(io) : Promise.resolve({ signedIn: false, email: "" }),
    cursorBin ? readCursorAccount(io) : Promise.resolve({ signedIn: false, account: "" }),
  ]);

  const clis: AiCliDetection[] = [
    {
      id: "codex",
      name: "ChatGPT plan (Codex)",
      binary: "codex",
      installed: Boolean(codexBin),
      signedIn: Boolean(codexBin && codex.signedIn),
      account: codex.email,
      plan: codex.plan,
      installCommand: installCommand("codex", io),
      oneClickLabel: codexBin && codex.signedIn
        ? "Use your ChatGPT plan (Codex is signed in)"
        : "Use your ChatGPT plan",
    },
    {
      id: "claude",
      name: "Claude plan (Claude Code)",
      binary: "claude",
      installed: Boolean(claudeBin),
      signedIn: Boolean(claudeBin && claude.signedIn),
      account: claude.email,
      plan: "",
      installCommand: installCommand("claude", io),
      oneClickLabel: claudeBin && claude.signedIn
        ? "Use your Claude plan (Claude Code is signed in)"
        : "Use your Claude plan",
    },
    {
      id: "cursor",
      name: "Cursor plan",
      binary: "cursor-agent",
      installed: Boolean(cursorBin),
      signedIn: Boolean(cursorBin && cursor.signedIn),
      account: cursor.account,
      plan: "",
      installCommand: "Install Cursor, then turn on the Agent CLI.",
      oneClickLabel: cursorBin && cursor.signedIn
        ? "Use your Cursor plan (Agent CLI is signed in)"
        : "Use your Cursor plan",
    },
  ];

  const envKeys: AiEnvKeyDetection[] = (["openai", "anthropic", "gemini"] as AiKeyKind[]).map((kind) => {
    const varName = ENV_KEY_VARS[kind];
    const found = Boolean(envValue(varName, env));
    const labels: Record<AiKeyKind, string> = {
      openai: "Use OPENAI_API_KEY from this Mac",
      anthropic: "Use ANTHROPIC_API_KEY from this Mac",
      gemini: "Use GEMINI_API_KEY from this Mac",
      "openai-compat": "Use OPENAI_API_KEY from this Mac",
    };
    return { kind, varName, found, oneClickLabel: labels[kind] };
  });

  return {
    clis,
    envKeys,
    apple: { available: appleStatus.available, help: appleStatus.help },
  };
}

export function readEnvKey(kind: AiKeyKind, io: CliIo = defaultCliIo): string {
  return envValue(ENV_KEY_VARS[kind], io.env());
}
