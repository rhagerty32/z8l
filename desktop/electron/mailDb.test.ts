import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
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

function cache(): MailCache {
  return {
    account: { email: "me@x.com", displayName: "Me", color: "blue" },
    people: { "a@x.com": person("a@x.com") },
    conversations: [conversation("t1"), conversation("t2")],
    messages: {
      t1: [message("m1", "t1"), message("m2", "t1", "second")],
      t2: [message("m3", "t2")],
    },
    gmailLabels: [{ id: "Label_1", name: "Clients", type: "user" }],
    historyID: "50",
    pageCursors: { "box:inbox": "cursor" },
    lastSyncedAt: 100,
  };
}

test("sqlite stores the mailbox and rewrites only changed rows", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const original = cache();
    const first = db.apply(original);
    assert.ok(first.written > 1);
    assert.equal(first.deleted, 0);
    assert.equal(db.apply(original).written, 0);

    const patched = {
      ...original,
      conversations: original.conversations.map((item) => (item.id === "t1" ? { ...item, unread: false } : item)),
    };
    const second = db.apply(patched);
    assert.equal(second.written, 1);
    assert.equal(second.deleted, 0);

    const loaded = db.load();
    assert.equal(loaded.historyID, "50");
    assert.equal(loaded.conversations.map((item) => item.id).join(), "t1,t2");
    assert.equal(loaded.conversations[0]?.unread, false);
    assert.equal(loaded.messages.t1?.map((item) => item.body).join("|"), "hello|second");
    assert.equal(loaded.gmailLabels[0]?.name, "Clients");
    assert.equal(loaded.pageCursors["box:inbox"], "cursor");
    assert.equal(loaded.account?.email, "me@x.com");

    const removed = {
      ...patched,
      conversations: patched.conversations.filter((item) => item.id !== "t2"),
      messages: { t1: patched.messages.t1! },
    };
    const third = db.apply(removed);
    assert.equal(third.deleted, 2);
    const after = db.load();
    assert.deepEqual(after.conversations.map((item) => item.id), ["t1"]);
    assert.equal(after.messages.t2, undefined);

    db.clear();
    assert.equal(db.load().conversations.length, 0);
    assert.equal(db.isReady(), true);
    assert.equal(fs.statSync(path.join(dir, "mail.sqlite")).mode & 0o777, 0o600);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a mail.json import becomes sqlite and the backup is removed on the next open", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase, normalizeMailCache } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-json-"));
  const jsonPath = path.join(dir, "mail.json");
  const backupPath = path.join(dir, "mail.json.pre-sqlite");
  const dbPath = path.join(dir, "mail.sqlite");
  fs.writeFileSync(jsonPath, JSON.stringify(cache()));
  const db = MailDatabase.open(dbPath);
  try {
    assert.equal(db.isEmpty(), true);
    db.importCache(normalizeMailCache(JSON.parse(fs.readFileSync(jsonPath, "utf8"))));
    fs.renameSync(jsonPath, backupPath);
    assert.equal(db.isReady(), true);
    assert.equal(db.load().conversations.length, 2);
    db.close();

    const again = MailDatabase.open(dbPath);
    again.retireLegacy(jsonPath, backupPath);
    assert.equal(fs.existsSync(backupPath), false);
    assert.equal(again.load().messages.t1?.length, 2);
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
