import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  captureCrash,
  crashRetryDelayMs,
  flushCrashQueue,
  readTelemetryState,
  setCrashReportingEnabled,
  type CrashReportingDeps,
} from "./crashReporting.js";
import { parseRelayConfig } from "./relayConfig.js";

const CONFIG = parseRelayConfig("https://abc.supabase.co", "anon-public-key")!;

function harness(overrides: Partial<CrashReportingDeps> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-crash-"));
  const logFile = path.join(root, "z8l.log");
  fs.writeFileSync(logFile, "boot ok\nsync for ryan@example.com thread 18c9f2a1b3d4e5f6\n");
  let now = 1_800_000_000_000;
  let ids = 0;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const deps: CrashReportingDeps = {
    dir: path.join(root, "crash-reports"),
    config: () => CONFIG,
    appVersion: "0.1.32",
    osVersion: "15.2",
    arch: "arm64",
    platform: "macos",
    environment: "development",
    homeDir: "/Users/ryan",
    logFile,
    now: () => now,
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status: 201 });
    },
    ...overrides,
  };
  return {
    deps,
    root,
    calls,
    advance: (ms: number) => {
      now += ms;
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

const boom = () => {
  const error = new Error("cannot open thread 18c9f2a1b3d4e5f6 for ryan@example.com");
  error.stack =
    "Error: cannot open thread\n    at openThread (/Users/ryan/app/dist/main.js:10:5)\n    at main (/Users/ryan/app/dist/main.js:20:1)";
  return error;
};

test("opt-in gating: off by default, nothing queued, no install id", () => {
  const h = harness();
  try {
    assert.equal(readTelemetryState(h.deps.dir).crashEnabled, false);
    assert.equal(captureCrash(h.deps, { errorType: "main-uncaught", error: boom() }), null);
    assert.equal(fs.existsSync(h.deps.dir), false, "no state or queue written while off");
  } finally {
    h.cleanup();
  }
});

test("no relay config (dev build) silently no-ops even when opted in", async () => {
  const h = harness({ config: () => null });
  try {
    setCrashReportingEnabled(h.deps, true);
    assert.equal(captureCrash(h.deps, { errorType: "main-uncaught", error: boom() }), null);
    assert.deepEqual(await flushCrashQueue(h.deps), { sent: 0, failed: 0, queued: 0 });
  } finally {
    h.cleanup();
  }
});

test("capture queues a scrubbed payload with the PostgREST row shape", async () => {
  const h = harness();
  try {
    setCrashReportingEnabled(h.deps, true);
    const payload = captureCrash(h.deps, {
      errorType: "main-uncaught",
      error: boom(),
      source: "main",
      nativeMinidump: { present: true, at: "2026-12-20T00:00:00.000Z" },
    });
    assert.ok(payload);
    assert.equal(payload.app_version, "0.1.32");
    assert.equal(payload.macos_version, "15.2");
    assert.equal(payload.arch, "arm64");
    assert.equal(payload.platform, "macos");
    assert.equal(payload.error_type, "main-uncaught");
    assert.equal(payload.error_name, "Error");
    assert.match(payload.fingerprint, /^[0-9a-f]{64}$/);
    assert.match(payload.install_id, /^[0-9a-f-]{36}$/);
    assert.equal(payload.native_minidump_present, true);
    const serialized = JSON.stringify(payload);
    assert.ok(!serialized.includes("ryan@example.com"), "no email anywhere in payload");
    assert.ok(!serialized.includes("18c9f2a1b3d4e5f6"), "no thread id anywhere in payload");
    assert.ok(!serialized.includes("/Users/ryan"), "no home dir anywhere in payload");
    assert.match(payload.stack_trace!, /at openThread \(~\/app\/dist\/main\.js:10:5\)/);
    assert.match(payload.log_tail!, /boot ok/);

    // Same crash again while queued: deduped, queue stays at one.
    assert.equal(captureCrash(h.deps, { errorType: "main-uncaught", error: boom() }), null);

    const flushed = await flushCrashQueue(h.deps);
    assert.deepEqual(flushed, { sent: 1, failed: 0, queued: 0 });
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].url, "https://abc.supabase.co/rest/v1/crash_reports");
    const headers = h.calls[0].init.headers as Record<string, string>;
    assert.equal(headers.apikey, "anon-public-key");
    assert.equal(headers.Authorization, "Bearer anon-public-key");
    assert.equal(headers.Prefer, "return=minimal");
    assert.deepEqual(JSON.parse(String(h.calls[0].init.body)), payload);
  } finally {
    h.cleanup();
  }
});

test("queue persists across restarts and retries with backoff", async () => {
  let failures = 2;
  const h = harness({
    fetchImpl: async () => {
      if (failures-- > 0) return new Response("nope", { status: 503 });
      return new Response(null, { status: 201 });
    },
  });
  try {
    setCrashReportingEnabled(h.deps, true);
    captureCrash(h.deps, { errorType: "renderer-error", error: boom(), source: "The thread view" });

    // "Restart": a fresh deps object over the same directory still sees the queue.
    const restarted = { ...h.deps };
    assert.deepEqual(await flushCrashQueue(restarted), { sent: 0, failed: 1, queued: 1 });
    // Not due yet: immediate retry is a no-op.
    assert.deepEqual(await flushCrashQueue(restarted), { sent: 0, failed: 0, queued: 1 });
    h.advance(60_000);
    assert.deepEqual(await flushCrashQueue(restarted), { sent: 0, failed: 1, queued: 1 });
    h.advance(5 * 60_000);
    assert.deepEqual(await flushCrashQueue(restarted), { sent: 1, failed: 0, queued: 0 });
  } finally {
    h.cleanup();
  }
});

test("stale and exhausted reports are dropped, queue is capped", async () => {
  const h = harness({
    fetchImpl: async () => new Response("down", { status: 500 }),
  });
  try {
    setCrashReportingEnabled(h.deps, true);
    for (let i = 0; i < 25; i += 1) {
      const error = new Error(`boom ${i}`);
      error.stack = `Error: boom\n    at fn${i} (/app/main.js:1:1)`;
      captureCrash(h.deps, { errorType: "main-uncaught", error });
    }
    const queued = fs.readdirSync(path.join(h.deps.dir, "queue"));
    assert.equal(queued.length, 20, "queue capped at 20");

    h.advance(31 * 24 * 60 * 60 * 1000);
    const flushed = await flushCrashQueue(h.deps);
    assert.equal(flushed.sent, 0);
    assert.equal(flushed.queued, 0, "reports older than 30 days are pruned, not sent");
  } finally {
    h.cleanup();
  }
});

test("toggling off deletes queue + install id; back on mints a fresh id", () => {
  const h = harness();
  try {
    const on = setCrashReportingEnabled(h.deps, true);
    assert.ok(on.installId);
    // Publishing the same value again (renderer commits) must not rotate the id.
    assert.equal(setCrashReportingEnabled(h.deps, true).installId, on.installId);
    captureCrash(h.deps, { errorType: "main-uncaught", error: boom() });
    assert.equal(fs.readdirSync(path.join(h.deps.dir, "queue")).length, 1);

    const off = setCrashReportingEnabled(h.deps, false);
    assert.equal(off.installId, null, "both toggles off deletes the shared id");
    assert.equal(fs.readdirSync(path.join(h.deps.dir, "queue")).length, 0);

    const onAgain = setCrashReportingEnabled(h.deps, true);
    assert.ok(onAgain.installId);
    assert.notEqual(onAgain.installId, on.installId);
  } finally {
    h.cleanup();
  }
});

test("retry delay grows and caps", () => {
  const noJitter = () => 0.5;
  assert.equal(crashRetryDelayMs(1, noJitter), 30_000);
  assert.equal(crashRetryDelayMs(2, noJitter), 60_000);
  assert.equal(crashRetryDelayMs(3, noJitter), 120_000);
  assert.equal(crashRetryDelayMs(30, noJitter), 6 * 60 * 60 * 1000);
});

test("environment tag: unpackaged is development, packaged is production", async () => {
  const { telemetryEnvironment } = await import("./crashReporting.js");
  assert.equal(telemetryEnvironment(false), "development");
  assert.equal(telemetryEnvironment(true), "production");
  const h = harness();
  try {
    setCrashReportingEnabled(h.deps, true);
    const payload = captureCrash(h.deps, { errorType: "main-uncaught", error: boom() });
    assert.equal(payload?.environment, "development");
  } finally {
    h.cleanup();
  }
});

test("upload strips environment and retries once until the column migration lands", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const h = harness({
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) {
        return new Response(
          JSON.stringify({ code: "PGRST204", message: "Could not find the 'environment' column" }),
          { status: 400 },
        );
      }
      return new Response(null, { status: 201 });
    },
  });
  try {
    setCrashReportingEnabled(h.deps, true);
    captureCrash(h.deps, { errorType: "main-uncaught", error: boom() });
    assert.deepEqual(await flushCrashQueue(h.deps), { sent: 1, failed: 0, queued: 0 });
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].environment, "development");
    assert.ok(!("environment" in bodies[1]));
  } finally {
    h.cleanup();
  }
});
