import assert from "node:assert/strict";
import test from "node:test";
import {
  DraftDeleteOutbox,
  DraftDeleteWaitError,
  draftDeleteRetryMs,
  type DraftDeleteIntent,
} from "./draftDeleteOutbox.js";

function fakeStorage() {
  let rows: DraftDeleteIntent[] = [];
  return {
    load: () => rows.map((row) => ({ ...row })),
    save: (next: DraftDeleteIntent[]) => {
      rows = next.map((row) => ({ ...row }));
    },
    get rows() {
      return rows;
    },
  };
}

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    set: (fn: () => void) => {
      const id = next++;
      pending.set(id, fn);
      return id;
    },
    clear: (handle: unknown) => void pending.delete(handle as number),
    async fire() {
      const jobs = [...pending.values()];
      pending.clear();
      for (const job of jobs) job();
      // Let the async runner settle.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

test("fault: delete fails, app quits, relaunch retries and deletes", async () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  let clock = 1_000_000;
  const failing = new DraftDeleteOutbox(storage, {
    deleteDraft: async () => {
      throw new Error("offline");
    },
    now: () => clock,
    setTimer: timers.set,
    clearTimer: timers.clear,
    random: () => 1,
  });
  failing.enqueue({ account: "me@example.com", draftId: "d1", reason: "sent" });
  // Persisted before any delete attempt: quitting here loses nothing.
  assert.equal(storage.rows.length, 1);
  await timers.fire();
  assert.equal(storage.rows.length, 1);
  assert.equal(storage.rows[0]?.attempts, 1);

  // Quit + relaunch: a fresh outbox over the same storage.
  clock += 60_000;
  const deleted: string[] = [];
  const relaunched = new DraftDeleteOutbox(storage, {
    deleteDraft: async (intent) => {
      deleted.push(intent.draftId);
    },
    now: () => clock,
    setTimer: timers.set,
    clearTimer: timers.clear,
    random: () => 1,
  });
  await timers.fire();
  assert.deepEqual(deleted, ["d1"]);
  assert.equal(storage.rows.length, 0);
  assert.equal(relaunched.list().length, 0);
});

test("enqueue dedupes by account and draft/message id", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const outbox = new DraftDeleteOutbox(storage, {
    deleteDraft: async () => undefined,
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  outbox.enqueue({ account: "me@example.com", draftId: "d1", reason: "sent" });
  outbox.enqueue({ account: "me@example.com", draftId: "d1", reason: "cleared" });
  outbox.enqueue({ account: "other@example.com", draftId: "d1", reason: "sent" });
  assert.equal(storage.rows.length, 2);
});

test("a draft already gone in Gmail (404) counts as deleted", async () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const outbox = new DraftDeleteOutbox(storage, {
    deleteDraft: async () => {
      throw Object.assign(new Error("not found"), { status: 404 });
    },
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  outbox.enqueue({ draftId: "gone", reason: "deleted" });
  await timers.fire();
  assert.equal(storage.rows.length, 0);
});

test("fault: account switch waits instead of deleting under the wrong account", async () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  let clock = 0;
  const outbox = new DraftDeleteOutbox(storage, {
    deleteDraft: async () => {
      throw new DraftDeleteWaitError();
    },
    now: () => clock,
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  outbox.enqueue({ account: "first@example.com", draftId: "d1", reason: "sent" });
  await timers.fire();
  assert.equal(storage.rows.length, 1);
  assert.equal(storage.rows[0]?.attempts, 0, "waiting does not burn attempts");
  assert.ok((storage.rows[0]?.nextAt ?? 0) > clock);
});

test("message-id intents resolve and delete; backoff grows and caps", async () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const seen: string[] = [];
  const outbox = new DraftDeleteOutbox(storage, {
    deleteDraft: async (intent) => {
      seen.push(intent.gmailMessageID);
    },
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  outbox.enqueue({ gmailMessageID: "m-adopted", reason: "sent" });
  await timers.fire();
  assert.deepEqual(seen, ["m-adopted"]);
  assert.equal(draftDeleteRetryMs(1, () => 1), 5000);
  assert.equal(draftDeleteRetryMs(2, () => 1), 10000);
  assert.equal(draftDeleteRetryMs(30, () => 1), 300000);
});
