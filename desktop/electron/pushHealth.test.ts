import assert from "node:assert/strict";
import test from "node:test";
import {
  PUSH_HEALTH_GRACE_MS,
  createPushHealthMonitor,
  pushHealthFromRelay,
  pushHealthVisible,
} from "./pushHealth.js";

test("relay status maps onto connected, reconnecting, disconnected, and stalled", () => {
  assert.equal(pushHealthFromRelay({ state: "active" }, { joined: true, lastHeartbeatAt: 1_000, now: 2_000 }), "connected");
  assert.equal(pushHealthFromRelay({ state: "starting" }, { joined: false, lastHeartbeatAt: null, now: 2_000 }), "reconnecting");
  assert.equal(pushHealthFromRelay({ state: "error" }, { joined: false, lastHeartbeatAt: null, now: 2_000 }), "disconnected");
  assert.equal(
    pushHealthFromRelay({ state: "active" }, { joined: true, lastHeartbeatAt: 1_000, now: 1_000 + 90_000 }),
    "stalled",
  );
});

test("the indicator stays hidden while healthy and during the grace period", () => {
  assert.equal(PUSH_HEALTH_GRACE_MS >= 8_000, true);
  assert.equal(pushHealthVisible({ state: "connected", unhealthySince: null }, 50_000), false);
  assert.equal(pushHealthVisible({ state: "reconnecting", unhealthySince: 40_000 }, 40_000 + PUSH_HEALTH_GRACE_MS - 1), false);
  assert.equal(pushHealthVisible({ state: "reconnecting", unhealthySince: 40_000 }, 40_000 + PUSH_HEALTH_GRACE_MS), true);
  assert.equal(pushHealthVisible({ state: "stalled", unhealthySince: 10_000 }, 10_000 + PUSH_HEALTH_GRACE_MS), true);
});

test("a brief drop that recovers inside the grace period never becomes visible", () => {
  const timers: { fn: () => void; ms: number }[] = [];
  let now = 1_000;
  const monitor = createPushHealthMonitor({
    now: () => now,
    graceMs: 8_000,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length - 1;
    },
    clearTimer: (handle) => {
      timers[handle as number] = { fn: () => undefined, ms: 0 };
    },
  });
  monitor.note("connected");
  assert.equal(monitor.snapshot().visible, false);
  monitor.note("reconnecting");
  now = 4_000;
  monitor.note("connected");
  for (const timer of timers) timer.fn();
  assert.equal(monitor.snapshot().visible, false);
  assert.equal(monitor.snapshot().state, "connected");
});

test("a drop that lasts past the grace period becomes visible until reconnect", () => {
  const timers: (() => void)[] = [];
  let now = 1_000;
  const monitor = createPushHealthMonitor({
    now: () => now,
    graceMs: 8_000,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length - 1;
    },
    clearTimer: (handle) => {
      timers[handle as number] = () => undefined;
    },
  });
  monitor.note("disconnected");
  now = 9_000;
  for (const fire of timers) fire();
  assert.equal(monitor.snapshot().visible, true);
  monitor.note("connected");
  assert.equal(monitor.snapshot().visible, false);
});

test("unchanged notes do not re-broadcast to renderers", () => {
  let now = 1_000;
  const seen: string[] = [];
  const monitor = createPushHealthMonitor({
    now: () => now,
    graceMs: 8_000,
    setTimer: () => 0,
    clearTimer: () => undefined,
    onChange: (snap) => seen.push(`${snap.state}:${snap.visible}`),
  });
  // The 2s health tick notes "connected" forever; only the first may emit.
  for (let i = 0; i < 30; i++) { now += 2_000; monitor.note("connected"); }
  assert.deepEqual(seen, ["connected:false"]);
  monitor.note("reconnecting");
  monitor.note("reconnecting");
  assert.deepEqual(seen, ["connected:false", "reconnecting:false"]);
  monitor.note("connected");
  monitor.note("connected");
  assert.deepEqual(seen, ["connected:false", "reconnecting:false", "connected:false"]);
});
