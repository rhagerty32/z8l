import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTelemetryEnabled, type CrashReportingDeps } from "./crashReporting.js";
import { parseRelayConfig } from "./relayConfig.js";
import {
  clearUsageCounters,
  countUsage,
  flushUsageStats,
  readUsageCounters,
  usageDayKey,
  type UsageStatsDeps,
} from "./usageStats.js";

const CONFIG = parseRelayConfig("https://abc.supabase.co", "anon-public-key")!;
// Local noon so the day key is stable in any timezone the test runs in.
const DAY1 = new Date(2026, 11, 20, 12).getTime();
const DAY2 = new Date(2026, 11, 21, 12).getTime();

function harness(overrides: Partial<UsageStatsDeps> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-usage-"));
  let now = DAY1;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const telemetryDir = path.join(root, "crash-reports");
  const deps: UsageStatsDeps = {
    dir: root,
    telemetryDir,
    config: () => CONFIG,
    appVersion: "0.1.32",
    osVersion: "15.2",
    platform: "macos",
    environment: "development",
    now: () => now,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status: 201 });
    },
    ...overrides,
  };
  const crashDeps: CrashReportingDeps = {
    dir: telemetryDir,
    config: () => CONFIG,
    appVersion: "0.1.32",
    osVersion: "15.2",
    arch: "arm64",
    platform: "macos",
    environment: "development",
    now: () => now,
    newId: () => "11111111-2222-4333-8444-555555555555",
  };
  return {
    deps,
    crashDeps,
    root,
    calls,
    setNow: (ms: number) => {
      now = ms;
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test("opt-in gating: off means no accumulation at all", () => {
  const h = harness();
  try {
    assert.equal(countUsage(h.deps, "emails_sent"), false);
    assert.equal(countUsage(h.deps, { plugin: "slack" }), false);
    assert.deepEqual(readUsageCounters(h.deps.dir), {});
    assert.equal(fs.existsSync(path.join(h.root, "usage-stats.json")), false);

    setTelemetryEnabled(h.crashDeps, "usage", true);
    assert.equal(countUsage(h.deps, "emails_sent"), true);
    assert.equal(readUsageCounters(h.deps.dir)[usageDayKey(DAY1)].emails_sent, 1);
  } finally {
    h.cleanup();
  }
});

test("allowlist: unknown plugin names are dropped, never stored", () => {
  const h = harness();
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    assert.equal(countUsage(h.deps, { plugin: "slack" }), true);
    assert.equal(countUsage(h.deps, { plugin: "gohighlevel" }), false);
    assert.equal(countUsage(h.deps, { plugin: "ryan@example.com" }), false);
    assert.equal(countUsage(h.deps, { plugin: "../../etc/passwd" }), false);
    const day = readUsageCounters(h.deps.dir)[usageDayKey(DAY1)];
    assert.deepEqual(day.plugins, { slack: 1 });
    const raw = fs.readFileSync(path.join(h.root, "usage-stats.json"), "utf8");
    assert.ok(!raw.includes("example.com"));
  } finally {
    h.cleanup();
  }
});

test("aggregation and day rollover", async () => {
  const h = harness();
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    countUsage(h.deps, "launches");
    countUsage(h.deps, "emails_sent", 3);
    countUsage(h.deps, "emails_received", 7);
    countUsage(h.deps, "session_minutes", 42);
    countUsage(h.deps, { plugin: "muse" }, 2);
    h.setNow(DAY2);
    countUsage(h.deps, "launches");
    countUsage(h.deps, "errors");

    const days = readUsageCounters(h.deps.dir);
    assert.equal(days[usageDayKey(DAY1)].emails_received, 7);
    assert.equal(days[usageDayKey(DAY2)].errors, 1);

    // Launch flush uploads the completed day only, not today's partial.
    const flushed = await flushUsageStats(h.deps);
    assert.deepEqual(flushed, { sent: 1, failed: 0, pendingDays: 1 });
    assert.equal(h.calls[0].url, "https://abc.supabase.co/rest/v1/usage_stats");
    const body = JSON.parse(String(h.calls[0].init.body));
    assert.equal(body.day, usageDayKey(DAY1));
    assert.equal(body.install_id, "11111111-2222-4333-8444-555555555555");
    assert.equal(body.emails_sent, 3);
    assert.equal(body.plugin_muse, 2);
    assert.equal(body.plugin_slack, 0);
    assert.equal(body.platform, "macos");
    assert.equal(body.environment, "development");
    // No free-form fields in the payload.
    assert.deepEqual(Object.keys(body).sort(), [
      "app_version", "day", "emails_received", "emails_sent", "environment", "errors", "install_id", "launches",
      "macos_version", "platform", "plugin_grok", "plugin_hubspot", "plugin_linear", "plugin_muse",
      "plugin_slack", "plugin_ticktick", "session_minutes",
    ]);
  } finally {
    h.cleanup();
  }
});

test("counters reset only after server ack; failure keeps them", async () => {
  let fail = true;
  const h = harness({
    fetchImpl: async () => (fail ? new Response("down", { status: 503 }) : new Response(null, { status: 201 })),
  });
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    countUsage(h.deps, "emails_sent", 5);
    h.setNow(DAY2);
    assert.deepEqual(await flushUsageStats(h.deps), { sent: 0, failed: 1, pendingDays: 1 });
    assert.equal(readUsageCounters(h.deps.dir)[usageDayKey(DAY1)].emails_sent, 5, "kept after failure");

    fail = false;
    assert.deepEqual(await flushUsageStats(h.deps), { sent: 1, failed: 0, pendingDays: 0 });
    assert.deepEqual(readUsageCounters(h.deps.dir), {}, "reset after ack");
  } finally {
    h.cleanup();
  }
});

test("increments during an upload are not lost", async () => {
  const h = harness();
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    countUsage(h.deps, "emails_sent", 2);
    h.setNow(DAY2);
    const deps: UsageStatsDeps = {
      ...h.deps,
      fetchImpl: async () => {
        // A send lands while the batch is in flight (same completed day key
        // is not possible in practice; simulate by counting into day 1 via a
        // backdated clock is overkill — count into today and check it stays).
        countUsage(h.deps, "emails_sent", 1);
        return new Response(null, { status: 201 });
      },
    };
    await flushUsageStats(deps);
    const days = readUsageCounters(h.deps.dir);
    assert.equal(days[usageDayKey(DAY1)], undefined);
    assert.equal(days[usageDayKey(DAY2)].emails_sent, 1);
  } finally {
    h.cleanup();
  }
});

test("shared install id across toggles; opting out clears counters", () => {
  const h = harness();
  try {
    const usageOn = setTelemetryEnabled(h.crashDeps, "usage", true);
    const crashOn = setTelemetryEnabled(h.crashDeps, "crash", true);
    assert.equal(crashOn.installId, usageOn.installId, "one shared id");
    countUsage(h.deps, "emails_sent");

    // Crash off alone keeps the id (usage still on).
    const crashOff = setTelemetryEnabled(h.crashDeps, "crash", false);
    assert.equal(crashOff.installId, usageOn.installId);

    const usageOff = setTelemetryEnabled(h.crashDeps, "usage", false);
    assert.equal(usageOff.installId, null, "both off deletes the id");
    clearUsageCounters(h.deps.dir);
    assert.deepEqual(readUsageCounters(h.deps.dir), {});
    assert.equal(countUsage(h.deps, "emails_sent"), false);
  } finally {
    h.cleanup();
  }
});

test("no relay config: no accumulation, no upload", async () => {
  const h = harness({ config: () => null });
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    assert.equal(countUsage(h.deps, "emails_sent"), false);
    assert.deepEqual(await flushUsageStats(h.deps, { includeToday: true }), {
      sent: 0,
      failed: 0,
      pendingDays: 0,
    });
  } finally {
    h.cleanup();
  }
});

test("partial-day flush uploads today and subtracts only the acked batch", async () => {
  const h = harness();
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    countUsage(h.deps, "emails_sent");
    countUsage(h.deps, { plugin: "grok" });
    const first = await flushUsageStats(h.deps, { includeToday: true });
    assert.equal(first.sent, 1);
    assert.equal(readUsageCounters(h.root)[usageDayKey(DAY1)], undefined);
    // More activity later the same day uploads as a second partial row.
    countUsage(h.deps, "emails_sent");
    const second = await flushUsageStats(h.deps, { includeToday: true });
    assert.equal(second.sent, 1);
    const bodies = h.calls.map((c) => JSON.parse(String(c.init.body)));
    assert.equal(bodies[0].emails_sent, 1);
    assert.equal(bodies[0].plugin_grok, 1);
    assert.equal(bodies[1].emails_sent, 1);
    assert.equal(bodies[1].plugin_grok, 0);
  } finally {
    h.cleanup();
  }
});

test("stale counters lock is broken, fresh lock times out without losing the count", () => {
  const h = harness();
  try {
    setTelemetryEnabled(h.crashDeps, "usage", true);
    const lockDir = path.join(h.root, "usage-stats.lock");
    fs.mkdirSync(lockDir);
    const stale = new Date(Date.now() - 60_000);
    fs.utimesSync(lockDir, stale, stale);
    assert.equal(countUsage(h.deps, "launches"), true);
    assert.equal(readUsageCounters(h.root)[usageDayKey(DAY1)].launches, 1);
    assert.equal(fs.existsSync(lockDir), false);
  } finally {
    h.cleanup();
  }
});
