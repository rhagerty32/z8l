import assert from "node:assert/strict";
import test from "node:test";
import {
  decideThreadMotion,
  newMessagePillLabel,
  threadAtBottom,
  type MotionRow,
  type ThreadMotionInput,
} from "./threadMotion.ts";

const msg = (id: string, own = false): MotionRow => ({ id, kind: "message", messageIDs: [id], own });
const date = (id: string): MotionRow => ({ id, kind: "date", messageIDs: [], own: false });

function input(over: Partial<ThreadMotionInput>): ThreadMotionInput {
  return {
    threadID: "t1",
    previousThreadID: "t1",
    previousRows: [date("d1"), msg("m1"), msg("m2")],
    nextRows: [date("d1"), msg("m1"), msg("m2")],
    atBottom: true,
    reducedMotion: false,
    ...over,
  };
}

test("first render of a thread never animates", () => {
  const plan = decideThreadMotion(input({ previousThreadID: null, previousRows: null }));
  assert.equal(plan.animate, false);
  assert.equal(plan.skipReason, "initial");
  assert.equal(plan.showNewMessagePill, false);
});

test("switching threads never animates and never shows the pill", () => {
  const plan = decideThreadMotion(
    input({ previousThreadID: "t0", nextRows: [msg("x1"), msg("x2"), msg("x3")] }),
  );
  assert.equal(plan.animate, false);
  assert.equal(plan.skipReason, "thread-switch");
  assert.equal(plan.showNewMessagePill, false);
});

test("no change: nothing to animate", () => {
  const plan = decideThreadMotion(input({}));
  assert.equal(plan.animate, false);
  assert.deepEqual(plan.entering, []);
  assert.deepEqual(plan.leaving, []);
});

test("new message at the bottom while reading the bottom: animate and stay pinned", () => {
  const plan = decideThreadMotion(input({ nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3")] }));
  assert.equal(plan.animate, true);
  assert.deepEqual(plan.entering, ["m3"]);
  assert.deepEqual(plan.appendedMessages, ["m3"]);
  assert.equal(plan.pinToBottom, true);
  assert.equal(plan.showNewMessagePill, false);
});

test("new message while scrolled up: animate, do not pin, show the pill", () => {
  const plan = decideThreadMotion(
    input({ atBottom: false, nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3")] }),
  );
  assert.equal(plan.animate, true);
  assert.equal(plan.pinToBottom, false);
  assert.equal(plan.showNewMessagePill, true);
  assert.equal(plan.newMessageCount, 1);
});

test("several new messages count toward the pill", () => {
  const plan = decideThreadMotion(
    input({ atBottom: false, nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3"), msg("m4")] }),
  );
  assert.equal(plan.newMessageCount, 2);
  assert.equal(newMessagePillLabel(plan.newMessageCount), "2 new messages");
  assert.equal(newMessagePillLabel(1), "New message");
});

test("own sent reply is an appended message", () => {
  const plan = decideThreadMotion(input({ nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3", true)] }));
  assert.deepEqual(plan.appendedMessages, ["m3"]);
  assert.equal(plan.animate, true);
});

test("older mail arriving at the top is not a new message", () => {
  const plan = decideThreadMotion(
    input({ atBottom: false, nextRows: [msg("m0"), date("d1"), msg("m1"), msg("m2")] }),
  );
  assert.deepEqual(plan.earlierMessages, ["m0"]);
  assert.deepEqual(plan.appendedMessages, []);
  assert.equal(plan.showNewMessagePill, false);
});

test("a message added inside a digest row still counts as appended", () => {
  const digest = (ids: string[]): MotionRow => ({ id: "digest-m1", kind: "digest", messageIDs: ids, own: false });
  const plan = decideThreadMotion(
    input({ previousRows: [digest(["m1", "m2"])], nextRows: [digest(["m1", "m2", "m3"])], atBottom: false }),
  );
  assert.deepEqual(plan.appendedMessages, ["m3"]);
  assert.equal(plan.showNewMessagePill, true);
});

test("deleted message: animate the leave", () => {
  const plan = decideThreadMotion(input({ nextRows: [date("d1"), msg("m2")] }));
  assert.equal(plan.animate, true);
  assert.deepEqual(plan.leaving, ["m1"]);
});

test("last message removed while a new one arrives: the new one still counts", () => {
  const plan = decideThreadMotion(
    input({ atBottom: false, nextRows: [date("d1"), msg("m1"), msg("m3")] }),
  );
  assert.deepEqual(plan.appendedMessages, ["m3"]);
  assert.equal(plan.showNewMessagePill, true);
  assert.equal(plan.newMessageCount, 1);
});

test("reduced motion: instant changes, but the pill still appears when scrolled up", () => {
  const plan = decideThreadMotion(
    input({ reducedMotion: true, atBottom: false, nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3")] }),
  );
  assert.equal(plan.animate, false);
  assert.equal(plan.skipReason, "reduced-motion");
  assert.equal(plan.showNewMessagePill, true);
});

test("files view: no message animation", () => {
  const plan = decideThreadMotion(input({ filesView: true, nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3")] }));
  assert.equal(plan.animate, false);
  assert.equal(plan.skipReason, "view-switch");
});

test("find open: never pin and never offer the pill", () => {
  const plan = decideThreadMotion(
    input({ findOpen: true, atBottom: false, nextRows: [date("d1"), msg("m1"), msg("m2"), msg("m3")] }),
  );
  assert.equal(plan.pinToBottom, false);
  assert.equal(plan.showNewMessagePill, false);
});

test("bulk reload of a thread does not animate", () => {
  const plan = decideThreadMotion(
    input({ nextRows: ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => msg(id)) }),
  );
  assert.equal(plan.animate, false);
  assert.equal(plan.skipReason, "bulk");
});

test("threadAtBottom uses the 40px slack", () => {
  assert.equal(threadAtBottom({ scrollTop: 960, scrollHeight: 2000, clientHeight: 1000 }), true);
  assert.equal(threadAtBottom({ scrollTop: 900, scrollHeight: 2000, clientHeight: 1000 }), false);
});
