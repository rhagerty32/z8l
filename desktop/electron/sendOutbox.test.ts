import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SendOutbox, fileSendOutboxStorage, isOfflineSendError, type SendOutboxStorage } from "./sendOutbox.js";
import type { QueuedSendRecord, SendMailPayload, SendResultEvent } from "./types.js";

function payload(id = "m1"): SendMailPayload {
  return {
    kind: "reply",
    optimisticConversationID: "t1",
    optimisticMessage: {
      id,
      conversationID: "t1",
      from: "me@x.com",
      sentAt: "2026-12-20T12:00:00.000Z",
      body: "hello",
      recipientEmails: ["a@x.com"],
      attachments: [],
    },
    to: ["a@x.com"],
    cc: [],
    bcc: [],
    subject: "Hi",
    text: "hello",
    attachments: [],
  };
}

function harness(sendImpl?: (payload: SendMailPayload) => Promise<{ conversationID: string }>) {
  let stored: QueuedSendRecord[] = [];
  const storage: SendOutboxStorage = {
    load: () => structuredClone(stored),
    save: (records) => {
      stored = structuredClone(records);
    },
  };
  const sent: string[] = [];
  const results: SendResultEvent[] = [];
  let clock = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const outbox = new SendOutbox(storage, {
    send: async (item) => {
      sent.push(item.optimisticMessage.id);
      if (sendImpl) return sendImpl(item);
      return { conversationID: item.optimisticConversationID };
    },
    onResult: (event) => results.push(event),
    now: () => clock,
    setTimer: (fn, ms) => {
      const handle = ++seq;
      timers.set(handle, { at: clock + ms, fn });
      return handle;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
    offlineRetryMs: 30_000,
  });
  const tick = async (ms: number) => {
    clock += ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= clock).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      timers.delete(due[0]);
      due[1].fn();
      // Let the whole async attempt chain settle, however many microtask
      // hops the transport wrapper adds; two ticks was timing luck.
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { outbox, sent, results, tick, stored: () => stored, seed: (records: QueuedSendRecord[]) => { stored = records; } };
}

test("enqueue is durable before it returns, and the deadline sends once", async () => {
  const { outbox, sent, results, tick, stored } = harness();
  outbox.enqueue(payload(), 5000);
  assert.equal(stored().length, 1, "persisted synchronously, before the draft may clear");
  assert.equal(stored()[0]?.state, "queued");
  await tick(4999);
  assert.deepEqual(sent, []);
  await tick(1);
  assert.deepEqual(sent, ["m1"]);
  assert.deepEqual(results, [{ id: "m1", status: "sent", conversationID: "t1" }]);
  assert.equal(stored().length, 0, "sent record is forgotten");
});

test("undo cancels a queued send; after the deadline it is too late", async () => {
  const { outbox, sent, tick } = harness();
  outbox.enqueue(payload(), 5000);
  assert.equal(outbox.cancel("m1"), true);
  await tick(10_000);
  assert.deepEqual(sent, []);

  outbox.enqueue(payload("m2"), 5000);
  await tick(5000);
  assert.deepEqual(sent, ["m2"]);
  assert.equal(outbox.cancel("m2"), false);
});

test("quit flush sends queued mail immediately, ignoring undo time left", async () => {
  const { outbox, sent, results } = harness();
  outbox.enqueue(payload(), 5000);
  outbox.enqueue(payload("m2"), 5000);
  await outbox.flushAll();
  assert.deepEqual(sent, ["m1", "m2"]);
  assert.equal(results.filter((event) => event.status === "sent").length, 2);
});

test("relaunch completes queued sends and fails mid-send records without resending", async () => {
  const { outbox, sent, seed, stored } = harness();
  const base = { payload: payload(), deadline: 0, createdAt: 0, attempts: 0 };
  seed([
    { ...base, id: "m1", state: "queued" },
    { ...base, id: "m2", payload: payload("m2"), state: "sending", attempts: 1 },
  ]);
  outbox.recover();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(sent, ["m1"], "only the queued send completes; the mid-send one is never resent");
  const failed = outbox.failed();
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.id, "m2");
  assert.equal(failed[0]?.ambiguous, true);
  assert.match(failed[0]?.error ?? "", /check Sent/);
  outbox.ack("m2");
  assert.equal(stored().length, 0, "ack after draft restore forgets the record");
});

test("a definite failure keeps a failed record for draft restore", async () => {
  const { outbox, results, tick } = harness(async () => {
    throw new Error("Gmail API error (400): Invalid recipient");
  });
  outbox.enqueue(payload(), 5000);
  await tick(5000);
  assert.equal(results[0]?.status, "failed");
  assert.equal(outbox.failed().length, 1);
  assert.equal(outbox.failed()[0]?.ambiguous, false);
});

test("an offline failure stays queued and retries; ambiguous does not", async () => {
  let calls = 0;
  const { outbox, results, tick } = harness(async (item) => {
    calls += 1;
    if (calls === 1) throw new Error("fetch failed (ENOTFOUND) The message may have gone through");
    return { conversationID: item.optimisticConversationID };
  });
  outbox.enqueue(payload(), 5000);
  await tick(5000);
  assert.equal(results[0]?.status, "offline");
  assert.equal(outbox.list()[0]?.state, "queued", "still queued, draft stays cleared, mail not lost");
  await tick(30_000);
  assert.equal(results[1]?.status, "sent");
  assert.equal(outbox.list().length, 0);
});

test("offline classification only matches provably-unsent failures", () => {
  assert.equal(isOfflineSendError(new Error("fetch failed (ENOTFOUND)")), true);
  assert.equal(isOfflineSendError(new Error("getaddrinfo EAI_AGAIN gmail.googleapis.com")), true);
  assert.equal(isOfflineSendError(new Error("fetch failed")), false);
  assert.equal(isOfflineSendError(new Error("socket hang up")), false);
});

test("file storage round-trips and quarantines a corrupt outbox", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-send-outbox-"));
  const file = path.join(dir, "send-outbox.json");
  const storage = fileSendOutboxStorage(() => file);
  const record: QueuedSendRecord = {
    id: "m1",
    payload: payload(),
    deadline: 123,
    createdAt: 100,
    state: "queued",
    attempts: 0,
  };
  storage.save([record]);
  assert.deepEqual(storage.load(), [record]);
  storage.save([]);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, "{corrupt");
  assert.deepEqual(storage.load(), []);
  assert.equal(fs.readdirSync(dir).some((name) => name.includes(".corrupt-")), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a reused optimistic id does not overwrite a queued send", () => {
  const { outbox } = harness();
  outbox.enqueue(payload("m1"), 5000);
  assert.throws(() => outbox.enqueue(payload("m1"), 5000), /already queued/);
  assert.equal(outbox.list().length, 1);
});

test("persist failure after a landed send does not mark it failed", async () => {
  let stored: QueuedSendRecord[] = [];
  let failSave = false;
  const results: SendResultEvent[] = [];
  const outbox = new SendOutbox(
    {
      load: () => structuredClone(stored),
      save: (records) => {
        if (failSave) throw new Error("disk full");
        stored = structuredClone(records);
      },
    },
    {
      send: async () => {
        failSave = true; // the delete-after-send persist will fail
        return { conversationID: "t1" };
      },
      onResult: (event) => results.push(event),
      now: () => 1_000_000,
      setTimer: () => 1,
      clearTimer: () => {},
    },
  );
  outbox.enqueue(payload("m1"), 0);
  await outbox.flushAll();
  assert.deepEqual(results.map((r) => r.status), ["sent"]);
  assert.equal(outbox.list().length, 0);
});

test("persist failure before sending keeps the record queued and unsent", async () => {
  let stored: QueuedSendRecord[] = [];
  let saves = 0;
  const sent: string[] = [];
  const results: SendResultEvent[] = [];
  const outbox = new SendOutbox(
    {
      load: () => structuredClone(stored),
      save: (records) => {
        saves += 1;
        if (saves === 2) throw new Error("disk full"); // the sending-state persist
        stored = structuredClone(records);
      },
    },
    {
      send: async (item) => {
        sent.push(item.optimisticMessage.id);
        return { conversationID: "t1" };
      },
      onResult: (event) => results.push(event),
      now: () => 1_000_000,
      setTimer: () => 1,
      clearTimer: () => {},
    },
  );
  outbox.enqueue(payload("m1"), 0);
  await outbox.flushAll();
  assert.deepEqual(sent, [], "never send what could not be recorded as sending");
  assert.equal(outbox.list()[0]?.state, "queued");
  assert.deepEqual(results.map((r) => r.status), ["offline"]);
});
