import assert from "node:assert/strict";
import test from "node:test";
import { ticktickAllDayDueDate } from "./ticktickDue.ts";

test("an all-day due date uses the TickTick stamp", () => {
  assert.equal(ticktickAllDayDueDate("2026-12-21", -420), "2026-12-21T00:00:00-0700");
  assert.equal(ticktickAllDayDueDate("2026-12-21", 0), "2026-12-21T00:00:00+0000");
  assert.equal(ticktickAllDayDueDate("Dec 21", 0), "");
});
