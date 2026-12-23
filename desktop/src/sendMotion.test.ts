import assert from "node:assert/strict";
import test from "node:test";
import { queuedIDForMessage } from "./pendingSendOverlay.ts";
import {
  DRAFT_SAVED_MS,
  SEND_CHECK_MS,
  SEND_HANDOFF_MS,
  SEND_QUEUE_SPIN_MS,
  SEND_UNDO_MS,
  messageSendPhase,
  remainingUndoMs,
  undoHairlineDelayMs,
} from "./sendMotion.ts";

test("send motion stays inside the UI duration budget except the undo hairline", () => {
  assert.equal(SEND_UNDO_MS, 5000);
  assert.ok(SEND_QUEUE_SPIN_MS <= 160);
  assert.ok(SEND_HANDOFF_MS <= 300);
  assert.ok(SEND_CHECK_MS <= 800);
  assert.ok(DRAFT_SAVED_MS <= 2000);
});

test("remaining undo time never goes negative", () => {
  assert.equal(remainingUndoMs(1_000, 1_400), 0);
  assert.equal(remainingUndoMs(2_000, 1_250), 750);
});

test("hairline delay rewinds a remount to the elapsed undo time", () => {
  assert.equal(undoHairlineDelayMs(6_000, 5_000, 1_000), 0);
  assert.equal(undoHairlineDelayMs(6_000, 5_000, 3_000), -2_000);
});

test("message send phase prefers undo, then sending, then the sent check", () => {
  const queued = queuedIDForMessage;
  assert.equal(messageSendPhase("m1", ["m1"], ["m1"], ["m1"], queued), "undo");
  assert.equal(messageSendPhase("m1", [], ["m1"], ["m1"], queued), "sending");
  assert.equal(messageSendPhase("m1", [], [], ["m1"], queued), "sent");
  assert.equal(messageSendPhase("m1", [], [], [], queued), null);
});
