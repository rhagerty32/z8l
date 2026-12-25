import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MailDatabase } from "./mailDb.js";
import { MailDbWriterHost } from "./mailDbWriterHost.js";
import type { Conversation, MailCache, Message, Person } from "./types.js";

let sqliteOk = false;
try {
  await import("node:sqlite");
  sqliteOk = true;
} catch {
  sqliteOk = false;
}

function person(email: string): Person {
  return { name: email, email, initials: "A", color: "blue" };
}

function message(id: string, conversationID: string, body = "hello"): Message {
  return {
    id,
    conversationID,
    from: "a@x.com",
    sentAt: "2026-01-01T00:00:00.000Z",
    body,
    recipientEmails: ["b@x.com"],
    attachments: [],
  };
}

function conversation(id: string): Conversation {
  return {
    id,
    accountID: "me@x.com",
    mailbox: "inbox",
    inboxTab: "primary",
    subject: id,
    participantEmails: ["a@x.com"],
    lastMessageAt: "2026-01-01T00:00:00.000Z",
    unread: true,
    localTitle: null,
    pinnedAt: null,
  };
}

function cache(body = "hello"): MailCache {
  return {
    account: { email: "me@x.com", displayName: "Me", color: "blue" },
    people: { "a@x.com": person("a@x.com") },
    conversations: [conversation("t1")],
    messages: { t1: [message("m1", "t1", body)] },
    gmailLabels: [],
    historyID: "50",
    pageCursors: {},
    lastSyncedAt: 100,
    accountUnread: 1,
  };
}

test("the SQLite writer runs off the main thread and flushes before shutdown", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-writer-"));
  const file = path.join(dir, "mail.sqlite");
  const seed = MailDatabase.open(file);
  seed.apply(cache());
  seed.close();

  const host = new MailDbWriterHost(file);
  const reader = MailDatabase.open(file);
  try {
    assert.ok(host.threadID !== null && host.threadID !== 0, "writes run on a worker thread");
    await host.apply(cache("updated"));
    await host.flush();
    assert.equal(reader.readThread("t1")[0]?.body, "updated");

    host.applySync(cache("flushed"));
    assert.equal(reader.readThread("t1")[0]?.body, "flushed");
  } finally {
    await host.close();
    reader.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a cloned cache writes only rows whose JSON changed", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-writer-"));
  const file = path.join(dir, "mail.sqlite");
  const db = MailDatabase.open(file);
  try {
    const original = cache();
    db.apply(original);
    const cloned = structuredClone(original);
    assert.equal(db.apply(cloned, { byValue: true }).written, 0);
    cloned.messages.t1 = [message("m1", "t1", "changed")];
    assert.ok(db.apply(cloned, { byValue: true }).written > 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the writer applies changesets, then a full apply after clear", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailWriteBaseline, changesetRowCount } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-writer-changeset-"));
  const file = path.join(dir, "mail.sqlite");
  const host = new MailDbWriterHost(file);
  const reader = MailDatabase.open(file);
  try {
    const baseline = new MailWriteBaseline();
    const original = cache();

    // First write: no baseline, full cache crosses.
    const first = baseline.prepare(original);
    assert.equal(first.kind, "full");
    if (first.kind === "full") await host.apply(first.cache);
    await host.flush();
    assert.equal(reader.readThread("t1")[0]?.body, "hello");

    // Unchanged: a zero-row changeset, sync path included.
    const unchanged = baseline.prepare(original);
    assert.equal(unchanged.kind, "changeset");
    if (unchanged.kind === "changeset") {
      assert.equal(changesetRowCount(unchanged.changeset), 0);
      host.applyChangesetSync(unchanged.changeset);
    }
    assert.equal(reader.readThread("t1")[0]?.body, "hello");

    // One changed message: one row crosses, body updates.
    const edited: MailCache = {
      ...original,
      messages: { t1: [{ ...original.messages.t1![0]!, body: "incremental" }] },
    };
    const editWrite = baseline.prepare(edited);
    assert.equal(editWrite.kind, "changeset");
    if (editWrite.kind === "changeset") {
      assert.equal(changesetRowCount(editWrite.changeset), 1);
      await host.applyChangeset(editWrite.changeset);
    }
    await host.flush();
    assert.equal(reader.readThread("t1")[0]?.body, "incremental");

    // Meta-only, then a deletion, both as changesets.
    const metaOnly = { ...edited, historyID: "77" };
    const metaWrite = baseline.prepare(metaOnly);
    if (metaWrite.kind === "changeset") {
      assert.equal(changesetRowCount(metaWrite.changeset), 1);
      host.applyChangesetSync(metaWrite.changeset);
    }
    assert.equal(reader.load().historyID, "77");

    const removed: MailCache = { ...metaOnly, people: {}, conversations: [], messages: {} };
    const deleteWrite = baseline.prepare(removed);
    if (deleteWrite.kind === "changeset") await host.applyChangeset(deleteWrite.changeset);
    await host.flush();
    assert.equal(reader.load().conversations.length, 0);
    assert.equal(reader.readThread("t1").length, 0);

    // Clear resets the baseline; the next write is a full apply that
    // rewrites rows instead of diffing them away against pre-clear state.
    host.clearSync();
    baseline.invalidate();
    const afterClear = baseline.prepare(original);
    assert.equal(afterClear.kind, "full");
    if (afterClear.kind === "full") host.applySync(afterClear.cache);
    assert.equal(reader.readThread("t1")[0]?.body, "hello");
    assert.equal(reader.load().historyID, "50");
  } finally {
    await host.close();
    reader.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the seq guard drops stale full and changeset writes alike", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { Worker } = await import("node:worker_threads");
  const { diffMailCache, snapshotMailCache } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-writer-seq-"));
  const file = path.join(dir, "mail.sqlite");
  const worker = new Worker(new URL("./mailDbWriter.js", import.meta.url), { workerData: { path: file } });
  const reader = MailDatabase.open(file);
  try {
    const replies = new Map<number, (ok: boolean) => void>();
    worker.on("message", (message: { id: number; ok: boolean }) => replies.get(message.id)?.(message.ok));
    const send = (request: Record<string, unknown>) =>
      new Promise<boolean>((resolve) => {
        replies.set(request.id as number, resolve);
        worker.postMessage(request);
      });

    const newer = cache("newer");
    assert.equal(await send({ id: 1, type: "apply", cache: newer, seq: 10 }), true);
    // Stale changeset and stale full apply, both older than seq 10.
    const staleChangeset = diffMailCache(snapshotMailCache(newer), cache("stale"));
    assert.equal(await send({ id: 2, type: "applyChangeset", changeset: staleChangeset, seq: 5 }), true);
    assert.equal(await send({ id: 3, type: "apply", cache: cache("stale-full"), seq: 7 }), true);
    assert.equal(reader.readThread("t1")[0]?.body, "newer");

    // A newer changeset still lands.
    const freshChangeset = diffMailCache(snapshotMailCache(newer), {
      ...newer,
      messages: { t1: [{ ...newer.messages.t1![0]!, body: "fresh" }] },
    });
    assert.equal(await send({ id: 4, type: "applyChangeset", changeset: freshChangeset, seq: 11 }), true);
    assert.equal(reader.readThread("t1")[0]?.body, "fresh");
  } finally {
    await worker.terminate();
    reader.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
