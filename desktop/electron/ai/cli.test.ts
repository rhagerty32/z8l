import assert from "node:assert/strict";
import test from "node:test";
import { extraBinDirs, installCommand } from "./cli.js";

test("PATH extras include Homebrew and ~/.local/bin", () => {
  const dirs = extraBinDirs({
    homedir: () => "/Users/dean",
    platform: () => "darwin",
    env: () => ({ HOME: "/Users/dean" }),
  });
  assert.ok(dirs.includes("/Users/dean/.local/bin"));
  assert.ok(dirs.includes("/opt/homebrew/bin"));
});

test("install commands match the vendor scripts T3 Code uses", () => {
  assert.match(installCommand("codex"), /chatgpt\.com\/codex\/install\.sh/);
  assert.match(installCommand("claude"), /claude\.ai\/install\.sh/);
});
