import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
  proc.stderr.resume();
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

test("parakeet helper keeps the model warm across sessions", { timeout: 30_000 }, async (t) => {
  if (process.platform !== "darwin") {
    t.skip("dictation helper runs on macOS");
    return;
  }
  ensureHelper();
  if (!fs.existsSync(helper)) {
    t.skip("z8l-speech is not built");
    return;
  }
  const modelDir = path.join(
    os.homedir(),
    "Library/Application Support/z8l-desktop-dev/models/parakeet-tdt-v3",
  );
  if (!fs.existsSync(modelDir)) {
    t.skip("Parakeet model is not downloaded");
    return;
  }

  const proc = spawn(helper, ["--engine", "parakeet", "--model-dir", modelDir], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  const events: Array<{ type?: string; message?: string }> = [];
  proc.stdout.setEncoding("utf8");
  proc.stderr.resume();
  proc.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    const lines = stdout.split("\n");
    stdout = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line) as { type?: string; message?: string });
      } catch {
        events.push({ message: line.trim() });
      }
    }
  });

  const waitFor = async (predicate: () => boolean, label: string, timeoutMs: number) => {
    const started = Date.now();
    while (!predicate()) {
      if (proc.exitCode != null || proc.signalCode != null) {
        assert.fail(`helper exited while waiting for ${label}: ${JSON.stringify(events)}`);
      }
      if (Date.now() - started > timeoutMs) {
        assert.fail(`timed out waiting for ${label}: ${JSON.stringify(events)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  try {
    await waitFor(() => events.some((event) => event.type === "ready"), "first ready", 12_000);
    const firstReady = Date.now();
    proc.stdin.write(encodeEndFrame());
    await waitFor(() => events.filter((event) => event.type === "end").length >= 1, "first end", 8000);
    await waitFor(() => events.filter((event) => event.type === "ready").length >= 2, "second ready", 8000);
    const secondReadyMs = Date.now() - firstReady;
    assert.ok(secondReadyMs < 1500, `second session took ${secondReadyMs} ms`);
    assert.equal(
      events.filter((event) => event.type === "phase" && /loading enhanced dictation/i.test(event.message ?? "")).length,
      1,
    );
    assert.equal(proc.exitCode, null);
    proc.stdin.write(encodeEndFrame());
    proc.stdin.end();
    await waitFor(() => proc.exitCode != null, "helper exit", 5000);
    assert.equal(proc.exitCode, 0);
  } finally {
    if (proc.exitCode == null && proc.signalCode == null) proc.kill("SIGKILL");
  }
});
