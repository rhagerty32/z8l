/**
 * Find and spawn vendor CLIs. Electron’s PATH often misses Homebrew and
 * ~/.local/bin, so we search the same extra dirs T3 Code does.
 *
 * CLI login/exec follows T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * https://github.com/pingdotgg/t3code — official CLIs own their credentials.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VENDOR_INSTALL: Record<"codex" | "claude", { posix: string; windows: string }> = {
  claude: {
    posix: "curl -fsSL https://claude.ai/install.sh | bash",
    windows: "irm https://claude.ai/install.ps1 | iex",
  },
  codex: {
    posix: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
    windows: "$env:CODEX_NON_INTERACTIVE='1'; irm https://chatgpt.com/codex/install.ps1 | iex",
  },
};

export type SpawnResult = {
  stdout: string;
  stderr: string;
  code: number | null;
};

export type CliIo = {
  homedir(): string;
  platform(): NodeJS.Platform;
  env(): NodeJS.ProcessEnv;
  which?(name: string, env: NodeJS.ProcessEnv): string | null;
  spawn?(command: string, args: string[], options: SpawnOptions): Promise<SpawnResult>;
};

export type SpawnOptions = {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs?: number;
  stdin?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
};

const defaultIo: CliIo = {
  homedir: () => os.homedir(),
  platform: () => process.platform,
  env: () => process.env,
};

export function extraBinDirs(io: CliIo = defaultIo): string[] {
  const home = io.homedir();
  const env = io.env();
  const dirs = [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/opt/homebrew/sbin",
  ];
  if (io.platform() === "win32") {
    const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    dirs.push(path.join(local, "Programs", "OpenAI", "Codex", "bin"));
    dirs.push(path.join(home, ".local", "bin"));
  }
  return [...new Set(dirs)];
}

export function cliEnv(io: CliIo = defaultIo): NodeJS.ProcessEnv {
  const env = { ...io.env() };
  const extra = extraBinDirs(io).join(path.delimiter);
  env.PATH = env.PATH ? `${extra}${path.delimiter}${env.PATH}` : extra;
  return env;
}

export function whichCli(name: string, io: CliIo = defaultIo): string | null {
  if (io.which) return io.which(name, cliEnv(io));
  const env = cliEnv(io);
  const entries = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const ext = io.platform() === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const dir of entries) {
    for (const suffix of ext) {
      const candidate = path.join(dir, name + suffix);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

export function installCommand(id: "codex" | "claude", io: CliIo = defaultIo): string {
  const row = VENDOR_INSTALL[id];
  return io.platform() === "win32" ? row.windows : row.posix;
}

export function runCli(
  command: string,
  args: string[],
  options: SpawnOptions,
  io: CliIo = defaultIo,
): Promise<SpawnResult> {
  if (io.spawn) return io.spawn(command, args, options);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env,
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };
    const timer =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            child.kill("SIGKILL");
            settle(() => reject(new Error(`${path.basename(command)} timed out.`)));
          }, options.timeoutMs)
        : null;
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      options.onStdout?.(text);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      options.onStderr?.(text);
    });
    child.on("error", (error) => settle(() => reject(error)));
    child.on("close", (code) => settle(() => resolve({ stdout, stderr, code })));
    if (options.stdin != null) {
      child.stdin?.end(options.stdin);
    } else {
      child.stdin?.end();
    }
  });
}

export function spawnCli(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd?: string,
): ChildProcess {
  return spawn(command, args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
}

export { defaultIo as defaultCliIo };
