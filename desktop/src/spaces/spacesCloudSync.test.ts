import assert from "node:assert/strict";
import test from "node:test";
import { shouldPullSpacesCloud, SPACES_CLOUD_TTL_MS } from "./spacesCloudSync.ts";

test("Spaces cloud pull skips interval and focus while the cache is fresh", () => {
  const now = 1_000_000;
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: null, now, reason: "interval" }), true);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - 60_000, now, reason: "interval" }), false);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - 60_000, now, reason: "focus" }), false);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - SPACES_CLOUD_TTL_MS, now, reason: "focus" }), true);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - 1_000, now, reason: "startup" }), true);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - 1_000, now, reason: "edit" }), true);
  assert.equal(shouldPullSpacesCloud({ lastSyncedAt: now - 1_000, now, reason: "manual" }), true);
});
