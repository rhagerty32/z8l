import assert from "node:assert/strict";
import test from "node:test";
import { FetchTimeoutError } from "./fetchTimeout.js";
import { classifySyncFailure, SyncHealthTracker, UNKNOWN_SYNC_HEALTH } from "./syncHealth.js";

test("health starts unknown and a first success is a transition", () => {
  const tracker = new SyncHealthTracker();
  assert.deepEqual(tracker.snapshot(), UNKNOWN_SYNC_HEALTH);
  assert.equal(tracker.noteSuccess(), true);
  assert.deepEqual(tracker.snapshot(), { status: "healthy", consecutiveFailures: 0, lastFailureAt: null });
  // Steady-state successes are not transitions: no push needed for each poll.
  assert.equal(tracker.noteSuccess(), false);
});

test("failures accumulate, keep their kind, and a success clears them", () => {
  const tracker = new SyncHealthTracker();
  tracker.noteSuccess();
  assert.equal(tracker.noteFailure("offline", 1_000), true);
  assert.deepEqual(tracker.snapshot(), { status: "offline", consecutiveFailures: 1, lastFailureAt: 1_000 });
  tracker.noteFailure("offline", 2_000);
  assert.equal(tracker.snapshot().consecutiveFailures, 2);
  assert.equal(tracker.noteSuccess(), true);
  assert.deepEqual(tracker.snapshot(), { status: "healthy", consecutiveFailures: 0, lastFailureAt: 2_000 });
});

test("reset returns to unknown (sign-out)", () => {
  const tracker = new SyncHealthTracker();
  tracker.noteFailure("error", 5);
  tracker.reset();
  assert.deepEqual(tracker.snapshot(), UNKNOWN_SYNC_HEALTH);
});

test("network-shaped failures classify offline; Gmail refusals classify error", () => {
  assert.equal(classifySyncFailure(new FetchTimeoutError(30_000, "Gmail")), "offline");
  assert.equal(classifySyncFailure(new Error("fetch failed")), "offline");
  assert.equal(classifySyncFailure(Object.assign(new Error("boom"), { cause: { code: "ENOTFOUND" } })), "offline");
  assert.equal(classifySyncFailure(Object.assign(new Error("no route"), { status: 0 })), "offline");
  assert.equal(classifySyncFailure(Object.assign(new Error("Gmail API error (401): unauthorized"), { status: 401 })), "error");
  assert.equal(classifySyncFailure(Object.assign(new Error("Gmail API error (500): backend"), { status: 500 })), "error");
  assert.equal(classifySyncFailure({ failure: new Error("getaddrinfo ENOTFOUND gmail.googleapis.com") }), "offline");
});
