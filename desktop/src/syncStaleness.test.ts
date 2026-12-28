import assert from "node:assert/strict";
import test from "node:test";
import type { SyncHealth } from "./desktopApi.ts";
import { STALE_AFTER_MS, syncStaleSegment } from "./syncStaleness.ts";

const NOW = 1_700_000_000_000;
const health = (status: SyncHealth["status"], consecutiveFailures = 0): SyncHealth => ({
  status,
  consecutiveFailures,
  lastFailureAt: consecutiveFailures ? NOW - 1_000 : null,
});
const segment = (partial: Partial<Parameters<typeof syncStaleSegment>[0]>) =>
  syncStaleSegment({
    health: health("healthy"),
    lastSyncedAt: NOW - 10_000,
    now: NOW,
    syncing: false,
    signedIn: true,
    ...partial,
  });

test("fresh healthy mail shows no segment", () => {
  assert.equal(segment({}), null);
  assert.equal(segment({ health: health("unknown"), lastSyncedAt: NOW - 60_000 }), null);
});

test("offline shows at once, with the age of the mail on screen", () => {
  const result = segment({ health: health("offline", 2), lastSyncedAt: NOW - 12 * 60_000 });
  assert.equal(result?.label, "Offline · 12m ago");
  assert.match(result?.title ?? "", /Last synced/);
  assert.match(result?.title ?? "", /2 failed attempts/);
});

test("a just-failed sync with recent mail is plain Offline, no age", () => {
  assert.equal(segment({ health: health("offline", 1), lastSyncedAt: NOW - 5_000 })?.label, "Offline");
});

test("sync errors and never-synced failures are labelled honestly", () => {
  assert.equal(segment({ health: health("error", 1), lastSyncedAt: NOW - 2 * 3_600_000 })?.label, "Sync failed · 2h ago");
  assert.equal(segment({ health: health("offline", 1), lastSyncedAt: null })?.label, "Offline · not synced yet");
});

test("healthy but long-unsynced mail is stale; the boundary is not", () => {
  assert.equal(segment({ lastSyncedAt: NOW - STALE_AFTER_MS }), null);
  assert.equal(segment({ lastSyncedAt: NOW - STALE_AFTER_MS - 60_000 })?.label, "Stale · 6m ago");
  assert.equal(segment({ health: health("unknown"), lastSyncedAt: NOW - 3 * 86_400_000 })?.label, "Stale · 3d ago");
});

test("syncing and signed-out suppress the segment", () => {
  const offline = { health: health("offline", 3), lastSyncedAt: NOW - 3_600_000 };
  assert.equal(segment({ ...offline, syncing: true }), null);
  assert.equal(segment({ ...offline, signedIn: false }), null);
});
