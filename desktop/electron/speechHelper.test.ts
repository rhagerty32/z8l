import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { encodeEndFrame, encodePcmFrame } from "./speechProtocol.js";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const helper = path.join(desktopRoot, "helpers", "z8l-speech");

function ensureHelper() {
  if (fs.existsSync(helper)) return;
  spawnSync(process.execPath, [path.join(desktopRoot, "scripts", "build-speech.mjs")], {
    cwd: desktopRoot,
    stdio: "inherit",
  });
}

function toneFrame(sampleCount: number, startSample: number): Buffer {
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const t = (startSample + i) / 16_000;
    samples[i] = 0.15 * Math.sin(2 * Math.PI * 220 * t);
  }
  return encodePcmFrame(samples);
}

test("speech helper stays alive while PCM frames keep arriving", { timeout: 20_000 }, async (t) => {
  if (process.platform !== "darwin") {
    t.skip("dictation helper runs on macOS");
    return;
  }
  ensureHelper();
  if (!fs.existsSync(helper)) {
    t.skip("z8l-speech is not built");
    return;
  }

  const proc = spawn(helper, [], { stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  const events: string[] = [];
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    const lines = stdout.split("\n");
    stdout = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) events.push(line.trim());
    }
  });

  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    proc.on("exit", (code, signal) => resolve({ code, signal }));
  });

  try {
    const readyAt = Date.now();
    while (!events.some((line) => line.includes('"type":"ready"') || line.includes('"type": "ready"'))) {
      if (Date.now() - readyAt > 12_000) {
        assert.fail(`helper never became ready: ${events.join(" | ") || "no output"}`);
      }
      const early = await Promise.race([
        exited.then((result) => result),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
      ]);
      if (early) assert.fail(`helper exited before ready: ${JSON.stringify(early)} ${events.join(" | ")}`);
    }

    let sent = 0;
    const started = Date.now();
    while (Date.now() - started < 3500) {
      if (proc.exitCode != null || proc.signalCode != null) break;
      proc.stdin.write(toneFrame(1600, sent));
      sent += 1600;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    assert.equal(proc.signalCode, null, `helper crashed with ${proc.signalCode} after ${events.join(" | ")}`);
    assert.equal(proc.exitCode, null, `helper exited early with ${proc.exitCode}: ${events.join(" | ")}`);

    proc.stdin.write(encodeEndFrame());
    proc.stdin.end();
    const finished = await Promise.race([
      exited,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    assert.ok(finished, "helper did not exit after the end frame");
    assert.equal(finished.signal, null);
    assert.equal(finished.code, 0);
  } finally {
    if (proc.exitCode == null && proc.signalCode == null) proc.kill("SIGKILL");
  }
});
