import { spawn } from "node:child_process";
import { shell } from "electron";
import { AiProviderError, type AiCliId, type AiSetupEvent } from "./types.js";
import { cancelChatGptSignIn } from "./chatgptSignIn.js";
import { cliEnv, installCommand, whichCli, type CliIo, defaultCliIo } from "./cli.js";
import { findCodex, startCodexLogin } from "./codexCli.js";
import { findClaude, startClaudeLogin } from "./claudeCli.js";
import { findCursorAgent, startCursorLogin } from "./cursorCli.js";

export type SetupEmitter = (event: AiSetupEvent) => void;

let loginCancelled = false;

export function cancelAiLogin(): void {
  loginCancelled = true;
  cancelChatGptSignIn();
}

export async function installVendorCli(
  id: Exclude<AiCliId, "cursor">,
  emit: SetupEmitter,
  io: CliIo = defaultCliIo,
): Promise<void> {
  const command = installCommand(id, io);
  emit({ phase: "install", status: "running", message: "Installing…", command });
  const env = cliEnv(io);
  const shell = io.platform() === "win32" ? "powershell.exe" : "/bin/bash";
  const args = io.platform() === "win32" ? ["-NoProfile", "-Command", command] : ["-lc", command];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(shell, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "Install didn’t finish."));
    });
  });
  const binary = id === "codex" ? "codex" : "claude";
  if (!whichCli(binary, io)) {
    throw new AiProviderError(
      "cli_missing",
      "Installed, but z8l still can’t find it.",
      "Give it a second, then try Sign in. If that fails, copy the install command.",
    );
  }
  emit({ phase: "install", status: "ok", message: "Installed.", command });
}

export async function loginVendorCli(
  id: AiCliId,
  emit: SetupEmitter,
  io: CliIo = defaultCliIo,
): Promise<void> {
  loginCancelled = false;
  emit({ phase: "signin", status: "running", message: "Starting sign-in…" });
  const onEvent = (event: { url?: string; message: string }) => {
    if (loginCancelled) return;
    emit({
      phase: "signin",
      status: event.url ? "url" : "waiting",
      message: event.message,
      url: event.url,
    });
  };
  if (id === "codex") {
    if (!findCodex(io)) throw new AiProviderError("cli_missing", "Codex isn’t installed.", "Install Codex first.");
    await startCodexLogin(onEvent, io, (url) => void shell.openExternal(url));
  } else if (id === "claude") {
    if (!findClaude(io)) {
      throw new AiProviderError("cli_missing", "Claude Code isn’t installed.", "Install Claude Code first.");
    }
    await startClaudeLogin(onEvent, io, (url) => void shell.openExternal(url));
  } else {
    if (!findCursorAgent(io)) {
      throw new AiProviderError(
        "cli_missing",
        "Cursor Agent CLI isn’t installed.",
        "Install Cursor, then turn on the Agent CLI.",
      );
    }
    await startCursorLogin(onEvent, io);
  }
  if (loginCancelled) {
    throw new AiProviderError("unknown", "Sign-in cancelled.", "Start again when you’re ready.");
  }
  emit({ phase: "signin", status: "ok", message: "Signed in." });
}
