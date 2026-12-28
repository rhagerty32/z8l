import assert from "node:assert/strict";
import test from "node:test";
import { createCoalescedCall } from "./coalesce.ts";

function harness(delayMs = 100, maxWaitMs?: number) {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const runs: number[] = [];
  const call = createCoalescedCall(() => runs.push(now), {
    delayMs,
    maxWaitMs,
    now: () => now,
    timers: {
      set(fn, ms) {
        const id = nextId++;
        timers.set(id, { fn, at: now + ms });
        return id;
      },
      clear(handle) {
        timers.delete(handle as number);
      },
    },
  });
  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = target;
  };
  return { call, runs, advance, setNow: (value: number) => { now = value; } };
}

test("a burst of keystrokes collapses into one trailing run", () => {
  const { call, runs, advance } = harness();
  call.schedule();
  advance(50);
  call.schedule();
  advance(50);
  call.schedule();
  assert.deepEqual(runs, []);
  advance(100);
  assert.deepEqual(runs, [200]);
  assert.equal(call.pending(), false);
});

test("continuous typing still runs at maxWait", () => {
  const { call, runs, advance } = harness(100, 250);
  for (let index = 0; index < 10; index += 1) {
    call.schedule();
    advance(50);
  }
  assert.deepEqual(runs, [250, 500]);
});

test("flush runs pending work now and only once", () => {
  const { call, runs, advance } = harness();
  assert.equal(call.flush(), false);
  call.schedule();
  advance(30);
  assert.equal(call.flush(), true);
  assert.deepEqual(runs, [30]);
  advance(200);
  assert.deepEqual(runs, [30], "the timer does not run it again");
  assert.equal(call.flush(), false);
});

test("cancel drops pending work", () => {
  const { call, runs, advance } = harness();
  call.schedule();
  call.cancel();
  assert.equal(call.pending(), false);
  advance(200);
  assert.deepEqual(runs, []);
});
