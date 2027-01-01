import assert from "node:assert/strict";
import test from "node:test";
import { detectAi } from "./detect.js";
import type { CliIo } from "./cli.js";

function io(input: { bins?: Record<string, string>; env?: NodeJS.ProcessEnv }): CliIo {
  return {
    homedir: () => "/tmp/z8l-home",
    platform: () => "darwin",
    env: () => input.env ?? {},
    which: (name) => input.bins?.[name] ?? null,
    spawn: async (command, args) => {
      if (command.endsWith("codex") && args[0] === "app-server") {
        return { stdout: "", stderr: "", code: 1 };
      }
      if (command.endsWith("claude") && args.includes("status")) {
        return { stdout: JSON.stringify({ loggedIn: true, email: "you@example.com" }), stderr: "", code: 0 };
      }
      return { stdout: "", stderr: "", code: 1 };
    },
  };
}

test("detects env keys without returning their values", async () => {
  const detection = await detectAi(
    io({ env: { OPENAI_API_KEY: "sk-abcdefghijklmnopqrstuvwxyz", PATH: "/usr/bin" } }),
    async () => ({ available: false, help: "off" }),
  );
  const openai = detection.envKeys.find((row) => row.kind === "openai");
  assert.equal(openai?.found, true);
  assert.equal(JSON.stringify(detection).includes("sk-abcdefghijklmnopqrstuvwxyz"), false);
  assert.equal(openai?.oneClickLabel, "Use OPENAI_API_KEY from this Mac");
});

test("a signed-in Claude CLI is offered first", async () => {
  const detection = await detectAi(
    io({ bins: { claude: "/tmp/claude" }, env: { PATH: "/tmp" } }),
    async () => ({ available: false, help: "off" }),
  );
  const claude = detection.clis.find((row) => row.id === "claude");
  assert.equal(claude?.installed, true);
  assert.equal(claude?.signedIn, true);
  assert.match(claude?.oneClickLabel ?? "", /Claude Code is signed in/);
});

test("missing CLIs still include an install command", async () => {
  const detection = await detectAi(io({ env: { PATH: "/usr/bin" } }), async () => ({ available: false, help: "off" }));
  const codex = detection.clis.find((row) => row.id === "codex");
  assert.equal(codex?.installed, false);
  assert.match(codex?.installCommand ?? "", /codex\/install\.sh/);
});
