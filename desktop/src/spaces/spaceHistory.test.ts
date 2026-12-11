import test from "node:test";
import assert from "node:assert/strict";
import { isSpaceThreadHistory, spaceBackResult } from "./spaceHistory.ts";

const thread = { z8lSpaceThread: true as const, id: "ask" };

test("a space thread history entry is the drill-in, and nothing else", () => {
  assert.equal(isSpaceThreadHistory(thread), true);
  assert.equal(isSpaceThreadHistory({ z8lSpaceThread: true, id: "" }), false);
  assert.equal(isSpaceThreadHistory(null), false);
  assert.equal(isSpaceThreadHistory({ id: "ask" }), false);
});

test("back from a drilled-in thread steps history; the pop returns to the list", () => {
  const open = { spacesOpen: true, loopReturn: true, historyState: thread };
  assert.deepEqual(spaceBackResult({ gesture: "chrome", ...open }), { kind: "history" });
  assert.deepEqual(spaceBackResult({ gesture: "mouse", ...open }), { kind: "history" });
  assert.deepEqual(spaceBackResult({ gesture: "pop", ...open, historyState: null }), { kind: "overview" });
});

test("back does nothing on the list, and forward reopens the thread", () => {
  assert.deepEqual(
    spaceBackResult({ gesture: "mouse", spacesOpen: true, loopReturn: false, historyState: null }),
    { kind: "ignore" },
  );
  assert.deepEqual(
    spaceBackResult({ gesture: "mouse", spacesOpen: false, loopReturn: true, historyState: thread }),
    { kind: "ignore" },
  );
  assert.deepEqual(
    spaceBackResult({ gesture: "pop", spacesOpen: true, loopReturn: false, historyState: thread }),
    { kind: "thread", id: "ask" },
  );
  assert.deepEqual(
    spaceBackResult({ gesture: "pop", spacesOpen: false, loopReturn: true, historyState: null }),
    { kind: "ignore" },
  );
});

test("a drilled-in thread with no history entry still closes", () => {
  assert.deepEqual(
    spaceBackResult({ gesture: "chrome", spacesOpen: true, loopReturn: true, historyState: null }),
    { kind: "overview" },
  );
});
