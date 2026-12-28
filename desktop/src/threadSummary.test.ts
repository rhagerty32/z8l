import assert from "node:assert/strict";
import test from "node:test";
import {
  initialSummaryState,
  isSummaryDismissed,
  parseSummaryDismissals,
  recordSummaryDismissal,
  reduceSummary,
  summaryPeekCover,
  summaryPeekVisible,
} from "./threadSummary.ts";

const ok = {
  status: "ok",
  summary: "Dean approved the pricing.",
  generatedAt: 123,
  cached: true,
} as const;

test("a cached summary is ready on probe and the peek shows", () => {
  const state = reduceSummary(initialSummaryState, { type: "probe", outcome: ok });
  assert.equal(state.view.phase, "ready");
  assert.equal(summaryPeekVisible(state), true);
});

test("a probe miss stays idle so the hook generates; empty hides the strip", () => {
  const miss = reduceSummary(initialSummaryState, { type: "probe", outcome: { status: "miss" } });
  assert.equal(miss.view.phase, "idle");
  assert.equal(summaryPeekVisible(miss), false);

  const empty = reduceSummary(initialSummaryState, { type: "probe", outcome: { status: "empty" } });
  assert.equal(empty.view.phase, "hidden");
  assert.equal(summaryPeekVisible(empty), false);
});

test("new mail under a summary flags it stale instead of dropping it", () => {
  const ready = reduceSummary(initialSummaryState, { type: "probe", outcome: ok });
  const stale = reduceSummary(ready, { type: "probe", outcome: { status: "miss" } });
  assert.equal(stale.view.phase, "ready");
  assert.equal(stale.view.phase === "ready" && stale.view.stale, true);
  assert.equal(summaryPeekVisible(stale), true);
});

test("pin, unpin, dismiss, undismiss", () => {
  const ready = reduceSummary(initialSummaryState, { type: "probe", outcome: ok });
  const pinned = reduceSummary(ready, { type: "pin" });
  assert.equal(pinned.pinned, true);
  assert.equal(reduceSummary(pinned, { type: "unpin" }).pinned, false);
  const dismissed = reduceSummary(pinned, { type: "dismiss" });
  assert.equal(dismissed.dismissed, true);
  assert.equal(dismissed.pinned, false);
  assert.equal(summaryPeekVisible(dismissed), false);
  assert.equal(summaryPeekVisible(reduceSummary(dismissed, { type: "undismiss" })), true);
});

test("generate keeps the previous summary visible while loading", () => {
  const ready = reduceSummary(initialSummaryState, { type: "probe", outcome: ok });
  const loading = reduceSummary(ready, { type: "generate-start" });
  assert.equal(loading.view.phase, "loading");
  assert.equal(loading.view.phase === "loading" && loading.view.previous?.summary, ok.summary);
  assert.equal(summaryPeekVisible(loading), true);
});

test("unavailable, empty, and error hide the strip entirely", () => {
  for (const outcome of [
    { status: "unavailable", help: "Turn on Apple Intelligence." },
    { status: "empty" },
    { status: "error", message: "Helper crashed." },
  ] as const) {
    const state = reduceSummary(initialSummaryState, { type: "generate", outcome });
    assert.equal(state.view.phase, "hidden");
    assert.equal(summaryPeekVisible(state), false);
  }
});

test("reset clears view and pin, carrying the persisted dismissal", () => {
  const ready = reduceSummary(initialSummaryState, { type: "probe", outcome: ok });
  const pinned = reduceSummary(ready, { type: "pin" });
  const reset = reduceSummary(pinned, { type: "reset", dismissed: true });
  assert.equal(reset.view.phase, "idle");
  assert.equal(reset.pinned, false);
  assert.equal(reset.dismissed, true);
});

test("dismissals key to the last message and cap", () => {
  let dismissals = recordSummaryDismissal({}, "conv-1", "msg-9");
  assert.equal(isSummaryDismissed(dismissals, "conv-1", "msg-9"), true);
  assert.equal(isSummaryDismissed(dismissals, "conv-1", "msg-10"), false);
  assert.equal(isSummaryDismissed(dismissals, "conv-2", "msg-9"), false);
  for (let i = 0; i < 250; i += 1) {
    dismissals = recordSummaryDismissal(dismissals, `conv-${i}`, "msg-1");
  }
  assert.equal(Object.keys(dismissals).length, 200);
});

test("dismissal parsing tolerates junk", () => {
  assert.deepEqual(parseSummaryDismissals(null), {});
  assert.deepEqual(parseSummaryDismissals("nope"), {});
  assert.deepEqual(parseSummaryDismissals('{"a":"m1","b":2}'), { a: "m1" });
});

test("peek cover fits line count, zero when off or dismissed", () => {
  assert.equal(summaryPeekCover(true, false, 1), 100);
  assert.equal(summaryPeekCover(true, false, 2), 118);
  assert.equal(summaryPeekCover(true, false, 0), 100);
  assert.equal(summaryPeekCover(false, false, 2), 0);
  assert.equal(summaryPeekCover(true, true, 2), 0);
});

test("summaries off (toggle or no-reply) reserves no peek cover even with a ready strip", () => {
  assert.equal(summaryPeekCover(false, false, 1), 0);
  assert.equal(summaryPeekCover(false, false, 2), 0);
});

test("streamed partials show in the peek as they grow; dismissed stays hidden", () => {
  const partial = reduceSummary(initialSummaryState, { type: "partial", text: "Waiting on Dean" });
  assert.equal(partial.view.phase, "ready");
  assert.equal(partial.view.phase === "ready" && partial.view.content.summary, "Waiting on Dean");
  assert.equal(summaryPeekVisible(partial), true);
  const dismissed = reduceSummary(partial, { type: "dismiss" });
  const after = reduceSummary(dismissed, { type: "partial", text: "Waiting on Dean to sign." });
  assert.equal(summaryPeekVisible(after), false);
});
