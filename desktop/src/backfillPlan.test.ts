import assert from "node:assert/strict";
import test from "node:test";
import {
  backfillEstimate,
  backfillWire,
  formatBackfillSize,
  formatBackfillTime,
  sanitizeBackfill,
  syncFillPercent,
  syncFillTip,
  threadsPerWeek,
  SECONDS_PER_THREAD,
} from "./backfillPlan.ts";

const WEEK = 7 * 24 * 60 * 60 * 1000;

test("the sync tip names the list, the threads saved, and the stop", () => {
  assert.deepEqual(syncFillTip({ have: 100, goal: 200, saved: 3751, list: "Primary", cap: 5000, until: null }), {
    title: "Downloading Primary",
    detail: "3,751 threads saved",
    aim: "Toward 5,000",
  });
  assert.equal(syncFillTip({ have: 1, goal: 2, saved: 1, list: "Inbox", cap: null, until: null }).aim, "Until Gmail runs out of older mail");
  const until = Date.parse("2024-01-09T12:00:00.000Z");
  const when = new Date(until).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  assert.equal(syncFillTip({ have: 1, goal: 2, saved: 12, list: "All mail", cap: null, until }).aim, `Back to ${when}`);
});

test("all time has no percent, a count or a date does", () => {
  assert.equal(syncFillPercent({ have: 4501, goal: 6002, saved: 4501, cap: null, until: null }), null);
  assert.equal(syncFillPercent({ have: 3750, goal: 5000, cap: 5000, until: null }), 75);
  const now = Date.parse("2026-01-09T00:00:00.000Z");
  const until = now - 365 * 24 * 60 * 60 * 1000;
  const halfway = now - Math.round((now - until) / 2);
  assert.equal(syncFillPercent({ have: 100, goal: 200, cap: null, until, oldest: halfway }, now), 50);
  assert.equal(syncFillPercent({ have: 100, goal: 200, cap: null, until, oldest: until - 1 }, now), 100);
  assert.equal(syncFillPercent({ have: 100, goal: 200, cap: null, until, oldest: null }, now), 0);
});

test("sanitizeBackfill only keeps the offered choices", () => {
  assert.deepEqual(sanitizeBackfill({ mode: "threads", threads: 10_000 }), { mode: "threads", threads: 10_000 });
  assert.deepEqual(sanitizeBackfill({ mode: "days", days: 365 }), { mode: "days", days: 365 });
  assert.deepEqual(sanitizeBackfill({ mode: "days", days: null }), { mode: "days", days: null });
  assert.deepEqual(sanitizeBackfill({ mode: "threads", threads: 12 }), { mode: "threads", threads: 5_000 });
  assert.deepEqual(sanitizeBackfill(null), { mode: "threads", threads: 5_000 });
});

test("threadsPerWeek needs a week of mail", () => {
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  assert.equal(threadsPerWeek([start, start + 1000]), null);
  const times = Array.from({ length: 70 }, (_, index) => start + index * (WEEK / 7));
  const rate = threadsPerWeek(times);
  assert.ok(rate != null && rate > 6 && rate < 8);
});

test("a thread count becomes a quota-paced estimate", () => {
  const wire = backfillWire({ mode: "threads", threads: 5_000 }, 1_000, [], 0);
  assert.equal(wire.goal, 5_000);
  assert.equal(wire.beforeMs, null);
  const estimate = backfillEstimate(wire, 1_000);
  assert.equal(estimate?.additional, 4_000);
  assert.equal(estimate?.seconds, 4_000 * SECONDS_PER_THREAD);
  assert.equal(formatBackfillTime(estimate!.seconds), "about 38 minutes");
  assert.equal(formatBackfillSize(estimate!.bytes), "about 8 MB");
});

test("a timeframe uses the stored weekly rate", () => {
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  const times = Array.from({ length: 20 }, (_, index) => start + index * WEEK);
  const now = start + 19 * WEEK;
  const wire = backfillWire({ mode: "days", days: 365 }, 20, times, now);
  assert.ok(wire.beforeMs != null && wire.beforeMs < now);
  assert.ok(wire.goal > 20);
  const estimate = backfillEstimate(wire, 20);
  assert.ok(estimate && estimate.additional > 0);
});

test("all time has no date cutoff", () => {
  const wire = backfillWire({ mode: "days", days: null }, 400, [], Date.now());
  assert.equal(wire.beforeMs, null);
  assert.equal(wire.goal, 400);
  assert.equal(backfillEstimate(wire, 400), null);
});
