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
