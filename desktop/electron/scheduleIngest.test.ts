import assert from "node:assert/strict";
import test from "node:test";
import { scheduleIngestAmbiguous, type ScheduleIngestOutcome } from "./scheduleIngest.js";

test("ingest failures that may have recorded the schedule are ambiguous", () => {
  const ambiguous: ScheduleIngestOutcome[] = [
    { ok: false },
    { ok: false },
    { ok: false, status: 500 },
    { ok: false, status: 503 },
    { ok: false, status: 408 },
    { ok: false, status: 429 },
  ];
  for (const result of ambiguous) assert.equal(scheduleIngestAmbiguous(result), true, JSON.stringify(result));
});

test("definitive ingest rejections are not ambiguous (orphan draft is deleted)", () => {
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(scheduleIngestAmbiguous({ ok: false, status }), false, String(status));
  }
  assert.equal(scheduleIngestAmbiguous({ ok: true, status: 201 }), false);
});
