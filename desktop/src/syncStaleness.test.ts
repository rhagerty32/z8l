import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SyncHealth } from "./desktopApi.ts";
import {
  STALE_AFTER_MS,
  shouldAutoRetryStale,
  staleRetryKey,
  syncStaleSegment,
  visibleStaleSegment,
} from "./syncStaleness.ts";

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

test("stale mail retries once for this lastSyncedAt before the pulse may show it", () => {
  const retryKey = staleRetryKey(NOW - 86_400_000);
  const due = {
    preview: false,
    signedIn: true,
    syncing: false,
    hasSegment: true,
    retryKey,
    retriedKey: null as string | null,
  };
  assert.equal(shouldAutoRetryStale(due), true);
  assert.equal(shouldAutoRetryStale({ ...due, syncing: true }), false);
  assert.equal(shouldAutoRetryStale({ ...due, preview: true }), false);
  assert.equal(shouldAutoRetryStale({ ...due, retriedKey: retryKey }), false);
  assert.equal(shouldAutoRetryStale({ ...due, retriedKey: retryKey, retryKey: staleRetryKey(NOW) }), true);
});

test("the inbox pulse retries stale mail before it shows Retry", () => {
  const chrome = readFileSync(new URL("./components/ShellChrome.tsx", import.meta.url), "utf8");
  assert.match(chrome, /retryStaleMail/);
  assert.match(chrome, /shouldAutoRetryStale/);
  assert.match(chrome, /visibleStaleSegment/);
  assert.match(chrome, /state\.mailSyncing/);
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  assert.match(store, /async retryStaleMail\(\)/);
});

test("the stale segment stays hidden until the automatic retry finishes", () => {
  const stale = segment({ lastSyncedAt: NOW - STALE_AFTER_MS - 60_000 });
  const retryKey = staleRetryKey(NOW - STALE_AFTER_MS - 60_000);
  assert.equal(visibleStaleSegment({ segment: stale, preview: false, retrying: false, retryKey, retriedKey: null }), null);
  assert.equal(visibleStaleSegment({ segment: stale, preview: false, retrying: true, retryKey, retriedKey: retryKey }), null);
  assert.equal(visibleStaleSegment({ segment: stale, preview: false, retrying: false, retryKey, retriedKey: retryKey })?.label, "Stale · 6m ago");
  assert.equal(visibleStaleSegment({ segment: stale, preview: true, retrying: false, retryKey, retriedKey: null })?.label, "Stale · 6m ago");
});
