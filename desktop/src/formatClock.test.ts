import assert from "node:assert/strict";
import test from "node:test";
import { sameClockMinute } from "./format.ts";

test("sameClockMinute matches stamps in the same local minute", () => {
  assert.equal(sameClockMinute("2026-12-20T23:43:01", "2026-12-20T23:43:59"), true);
});

test("sameClockMinute rejects a later minute and a bad stamp", () => {
  assert.equal(sameClockMinute("2026-12-20T23:43:01", "2026-12-20T23:44:00"), false);
  assert.equal(sameClockMinute("2026-12-20T23:43:01", "2026-12-21T23:43:01"), false);
  assert.equal(sameClockMinute("nope", "2026-12-20T23:43:01"), false);
});
