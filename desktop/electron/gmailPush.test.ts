import assert from "node:assert/strict";
import test from "node:test";
import {
  isNewerThanSynced,
  MIN_REMAINING_MS,
  RENEW_EVERY_MS,
  shouldRenewWatch,
  type WatchState,
} from "./gmailPush.js";
import { ResyncGate } from "./resyncGate.js";
import { FakeClock } from "./testSupport.js";

const TOPIC = "projects/z8l-prod/topics/gmail-push";
const HOUR = 3_600_000;

test("watch renews daily, on a new topic, and when little time is left", () => {
  const now = 1_800_000_000_000;
  const fresh: WatchState = { topic: TOPIC, watchedAt: now - HOUR, expiration: now + 7 * 24 * HOUR - HOUR, historyId: "1" };
  assert.equal(shouldRenewWatch(null, TOPIC, now), true);
  assert.equal(shouldRenewWatch(fresh, TOPIC, now), false);
  assert.equal(shouldRenewWatch(fresh, "projects/other/topics/x", now), true);
  assert.equal(shouldRenewWatch({ ...fresh, watchedAt: now - RENEW_EVERY_MS }, TOPIC, now), true);
  assert.equal(shouldRenewWatch({ ...fresh, expiration: now + MIN_REMAINING_MS - 1 }, TOPIC, now), true);
  assert.equal(shouldRenewWatch({ ...fresh, expiration: now - 1 }, TOPIC, now), true, "expired");
  assert.equal(shouldRenewWatch({ ...fresh, watchedAt: now + HOUR }, TOPIC, now), true, "clock went backwards");
});

test("history ids compare as 64-bit numbers", () => {
  assert.equal(isNewerThanSynced("100", "100"), false, "our own echo");
  assert.equal(isNewerThanSynced("101", "100"), true);
  assert.equal(isNewerThanSynced("5", ""), true);
  assert.equal(isNewerThanSynced("18446744073709551615", "18446744073709551614"), true);
  assert.equal(isNewerThanSynced("9", "10"), false);
});

test("automatic full resyncs back off: 10 min, 20 min, 40 min, capped, reset after a quiet day", () => {
  const clock = new FakeClock();
  const gate = new ResyncGate(clock);
  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
  clock.advanceToNext();
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true);
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), false, "second wait is 20 minutes");
  assert.ok(gate.retryInMs() > 9 * 60_000);
  void clock.sleep(25 * 60 * 60_000);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true);
  void clock.sleep(10 * 60_000 + 1);
  clock.advanceToNext();
  assert.equal(gate.tryAcquire(), true, "reset to 10 minutes after a quiet day");
});
