import assert from "node:assert/strict";
import test from "node:test";
import { ResyncGate } from "./resyncGate.js";

function fakeClock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    sleep: async () => {},
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("first resync is free, then the wait doubles", () => {
  const clock = fakeClock();
  const gate = new ResyncGate(clock, 600_000, 7_200_000);
  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
  clock.advance(600_000);
  assert.equal(gate.tryAcquire(), true);
  clock.advance(600_000);
  assert.equal(gate.tryAcquire(), false, "second strike waits 20 minutes");
  clock.advance(600_000);
  assert.equal(gate.tryAcquire(), true);
});

test("canAcquire does not consume; release undoes an acquisition that never ran", () => {
  const clock = fakeClock();
  const gate = new ResyncGate(clock, 600_000, 7_200_000);
  assert.equal(gate.canAcquire(), true);
  assert.equal(gate.canAcquire(), true);
  assert.equal(gate.tryAcquire(), true);
  gate.release();
  assert.equal(gate.canAcquire(), true, "failed recovery may retry next poll");
  gate.recordResync();
  assert.equal(gate.canAcquire(), false);
  gate.reset();
  assert.equal(gate.canAcquire(), true);
});
