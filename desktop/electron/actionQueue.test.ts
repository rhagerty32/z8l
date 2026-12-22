import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MailDatabase } from "./mailDb.js";
import { MailDbWriterHost } from "./mailDbWriterHost.js";
import {
  ACTION_QUEUE_KINDS,
  createActionQueue,
  sqliteLabelOutboxStorage,
  sqliteSendOutboxStorage,
} from "./actionQueue.js";
import { LabelOutbox, type EnqueueInput } from "./labelOutbox.js";
import { FakeClock } from "./testSupport.js";
import type { ArchiveIntent } from "./labelOutbox.js";

let sqliteOk = false;
try {
  await import("node:sqlite");
  sqliteOk = true;
} catch {
  sqliteOk = false;
}

const skip = sqliteOk ? false : "node:sqlite is not in this Node";

function intent(kind: EnqueueInput["kind"], threadID = "t1"): EnqueueInput {
  return {
    threadID,
    conversationID: threadID,
    kind,
    account: "me@example.com",
    prev: { mailbox: "inbox", inboxTab: "primary", unread: true, starred: false },
    knownMessageIDs: ["m1"],
  };
}

test("archive, star, read, and send persist in SQLite before any network call", { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-action-queue-"));
  const file = path.join(dir, "mail.sqlite");
  const db = MailDatabase.open(file);
  const queue = createActionQueue(db);
  try {
    for (const kind of ACTION_QUEUE_KINDS) {
      queue.enqueue({
        id: kind,
        kind,
        payload: { threadID: "t1" },
        idempotencyKey: `${kind}:t1`,
      });
    }
    const pending = queue.pending();
    assert.equal(pending.length, ACTION_QUEUE_KINDS.length);
    assert.deepEqual(
      pending.map((row) => row.kind),
      [...ACTION_QUEUE_KINDS],
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("queued actions survive a restart and replay in order", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-action-restart-"));
  const file = path.join(dir, "mail.sqlite");
  const first = MailDatabase.open(file);
  const queue = createActionQueue(first);
  queue.enqueue({ id: "a1", kind: "archive", payload: { threadID: "t1" }, idempotencyKey: "archive:t1" });
  queue.enqueue({ id: "s1", kind: "star", payload: { threadID: "t1" }, idempotencyKey: "star:t1" });
  queue.enqueue({ id: "r1", kind: "read", payload: { threadID: "t2" }, idempotencyKey: "read:t2" });
  first.close();

  const second = MailDatabase.open(file);
  const restored = createActionQueue(second);
  const seen: string[] = [];
  await restored.replay(async (row) => {
    seen.push(row.id);
    return { ok: true };
  });
  assert.deepEqual(seen, ["a1", "s1", "r1"]);
  assert.equal(restored.pending().length, 0);
  second.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("replay is idempotent and a permanent failure stays visible", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-action-idem-"));
  const file = path.join(dir, "mail.sqlite");
  const db = MailDatabase.open(file);
  const queue = createActionQueue(db);
  queue.enqueue({ id: "a1", kind: "archive", payload: { threadID: "t1" }, idempotencyKey: "archive:t1" });
  queue.enqueue({ id: "a1-dup", kind: "archive", payload: { threadID: "t1" }, idempotencyKey: "archive:t1" });
  assert.equal(queue.pending().length, 1);

  let calls = 0;
  await queue.replay(async () => {
    calls += 1;
    return { ok: false, permanent: true, error: "thread missing" };
  });
  assert.equal(calls, 1);
  assert.equal(queue.pending().length, 0);
  assert.equal(queue.failed()[0]?.error, "thread missing");
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("label and send outboxes reload from SQLite after the writer flushes", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-action-writer-"));
  const file = path.join(dir, "mail.sqlite");
  const seed = MailDatabase.open(file);
  seed.close();
  const host = new MailDbWriterHost(file);
  const reader = MailDatabase.open(file);
  try {
    const labels = sqliteLabelOutboxStorage({
      load: () => reader.loadActionPayloads("label") as ArchiveIntent[],
      save: (rows) => host.replaceActionPayloadsSync("label", rows),
    });
    const sends = sqliteSendOutboxStorage({
      load: () => reader.loadActionPayloads("send") as never[],
      save: (rows) => host.replaceActionPayloadsSync("send", rows),
    });
    const clock = new FakeClock(1_000);
    const outbox = new LabelOutbox(labels, clock);
    outbox.enqueue(intent("archive"));
    outbox.enqueue(intent("star"));
    outbox.enqueue(intent("read", "t2"));
    host.flushSync();
    const again = new LabelOutbox(
      sqliteLabelOutboxStorage({
        load: () => reader.loadActionPayloads("label") as ArchiveIntent[],
        save: (rows) => host.replaceActionPayloadsSync("label", rows),
      }),
      clock,
    );
    assert.equal(again.size, 3);
    sends.save([
      {
        id: "send-1",
        payload: { to: ["a@example.com"], subject: "Hi", body: "Hello" },
        state: "queued",
        sendAt: 2_000,
      } as never,
    ]);
    host.flushSync();
    assert.equal(sends.load().length, 1);
  } finally {
    await host.close();
    reader.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
