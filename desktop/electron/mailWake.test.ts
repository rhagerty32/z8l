import assert from "node:assert/strict";
import test from "node:test";
import { bindMailWake, type MailWakeReason } from "./mailWake.js";

test("resume, unlock, and online reconnect push and poll mail immediately", async () => {
  const listeners = new Map<string, () => void>();
  const polls: MailWakeReason[] = [];
  let reconnects = 0;
  const online: { current: (() => void) | null } = { current: null };
  bindMailWake({
    powerMonitor: {
      on(event, listener) {
        listeners.set(event, listener);
      },
    },
    target: {
      poll(reason) {
        polls.push(reason);
      },
      reconnectPush() {
        reconnects += 1;
      },
    },
    onOnline(listener) {
      online.current = listener;
    },
  });

  listeners.get("resume")?.();
  listeners.get("unlock-screen")?.();
  online.current?.();
  await Promise.resolve();

  assert.deepEqual(polls, ["wake", "unlock", "online"]);
  assert.equal(reconnects, 3);
});
