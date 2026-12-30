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
    accountUnread: 12,
  };
}

test("sqlite stores the mailbox and rewrites only changed rows", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const original = cache();
    const first = db.apply(original);
    const stats = db.statsMessages();
    assert.equal(stats.t1?.length, 2);
    assert.equal(stats.t2?.length, 1);
    assert.ok(stats.t1?.every((item) => item.from === "a@x.com" && item.recipientEmails?.[0] === "b@x.com"));
    assert.equal("body" in (stats.t1?.[0] ?? {}), false);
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
    assert.equal(loaded.accountUnread, 12);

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

test("sent headers stamp the people you emailed", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const { applySentStamps } = await import("./recentRecipients.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const original = cache();
    original.people["b@x.com"] = person("b@x.com");
    original.messages.t1 = [
      {
        ...message("m1", "t1"),
        from: "me@x.com",
        sentAt: "2026-04-02T00:00:00.000Z",
        recipientEmails: ["b@x.com"],
      },
    ];
    db.apply(original);
    assert.equal(db.emailedBackfillDone(), false);
    const self = new Set(["me@x.com"]);
    const applied = applySentStamps(original.people, db.outgoingRecipientRows([...self]), self);
    const changedKeys = Object.keys(applied.people).filter((key) => applied.people[key] !== original.people[key]);
    db.finishEmailedBackfill(applied.people, changedKeys);
    assert.equal(db.emailedBackfillDone(), true);
    assert.equal(db.load().people["b@x.com"]?.lastEmailedAt, "2026-04-02T00:00:00.000Z");
    assert.equal(db.outgoingRecipientRows([...self]).length > 0, true);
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

test("stats facts keep the local hour, and leave other mailboxes out", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-stats-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const stored = cache();
    stored.conversations = [
      conversation("eve"),
      conversation("noon"),
      conversation("sent"),
      { ...conversation("promo"), inboxTab: "promotions" },
      conversation("draft"),
    ];
    stored.messages = {
      eve: [{ ...message("m-eve", "eve"), from: "eve@x.com", sentAt: "2026-01-01T06:30:00.000Z" }],
      noon: [{ ...message("m-noon", "noon"), from: "noon@x.com", sentAt: "2026-06-01T18:00:00.000Z" }],
      sent: [{ ...message("m-sent", "sent"), from: "me@x.com", sentAt: "2026-06-01T18:00:00.000Z", recipientEmails: ["beau@x.com"] }],
      promo: [{ ...message("m-promo", "promo"), from: "promo@x.com", sentAt: "2026-06-01T18:00:00.000Z" }],
      draft: [{ ...message("m-draft", "draft"), from: "draft@x.com", sentAt: "2026-06-01T18:00:00.000Z", isDraft: true }],
    };
    db.apply(stored);
    const facts = db.statsFacts("America/Denver");
    assert.equal(facts.days["2025-12-31"]?.received, 1);
    assert.equal(facts.hours["2025"]?.received[23], 1);
    assert.equal(facts.hours["2026"]?.received[12], 1);
    assert.equal(facts.hours["2026"]?.sent[12], 1);
    assert.equal(facts.hours["2026"]?.received[23] ?? 0, 0);
    assert.equal(facts.received["2026"]?.["noon@x.com"], 1);
    assert.equal(facts.received["2026"]?.["promo@x.com"], undefined);
    assert.equal(facts.received["2026"]?.["draft@x.com"], undefined);
    assert.equal(facts.sent["2026"]?.["beau@x.com"], 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("contact history finds threads by participant, sender, and recipient", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-contact-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const stored = cache();
    stored.conversations = [
      { ...conversation("by-participant"), participantEmails: ["me@x.com", "a@x.com"] },
      { ...conversation("by-recipient"), participantEmails: ["me@x.com"] },
      { ...conversation("unrelated"), participantEmails: ["me@x.com", "z@x.com"] },
    ];
    stored.messages = {
      "by-participant": [{ ...message("m1", "by-participant"), from: "a@x.com", recipientEmails: ["me@x.com"] }],
      "by-recipient": [
        { ...message("m2", "by-recipient"), from: "me@x.com", recipientEmails: ["a@x.com"], ccEmails: ["c@x.com"] },
      ],
      unrelated: [{ ...message("m3", "unrelated"), from: "z@x.com", recipientEmails: ["me@x.com"] }],
    };
    db.apply(stored);
    const history = db.contactHistory("A@x.com");
    assert.deepEqual(
      history.threads.map((thread) => thread.conversationID).sort(),
      ["by-participant", "by-recipient"],
    );
    assert.equal(history.stats.threadCount, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a corrupt mail.sqlite is quarantined and rebuilt empty, not a brick", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-corrupt-"));
  const file = path.join(dir, "mail.sqlite");
  fs.writeFileSync(file, "this is not a sqlite database at all, just text padding padding");
  const db = MailDatabase.open(file);
  try {
    assert.ok(db.recoveredFromCorruption, "recovery is reported");
    assert.ok(fs.existsSync(db.recoveredFromCorruption!), "corrupt file is kept, not deleted");
    assert.match(path.basename(db.recoveredFromCorruption!), /^mail\.sqlite\.corrupt-/);
    assert.equal(db.isEmpty(), true, "rebuilt empty so sync refills from Gmail");
    // The rebuilt database is fully usable.
    db.apply(cache());
    assert.equal(db.load().conversations.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a healthy mail.sqlite opens without recovery", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-healthy-"));
  const file = path.join(dir, "mail.sqlite");
  const first = MailDatabase.open(file);
  first.apply(cache());
  const again = MailDatabase.open(file);
  try {
    assert.equal(again.recoveredFromCorruption, null);
    assert.equal(again.load().conversations.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("corrupt rows are counted for repair, and clear resets the diff baseline", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const { DatabaseSync } = await import("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-corrupt-"));
  const file = path.join(dir, "mail.sqlite");
  const db = MailDatabase.open(file);
  db.apply(cache());
  db.close();

  const raw = new DatabaseSync(file);
  raw.prepare("UPDATE conversations SET json = ? WHERE id = ?").run("{not json", "t1");
  raw.prepare("UPDATE messages SET json = ? WHERE id = ?").run('{"nope":true}', "m3");
  raw.close();

  const reopened = MailDatabase.open(file);
  try {
    const loaded = reopened.load();
    assert.deepEqual(loaded.conversations.map((c) => c.id), ["t2"], "corrupt conversation dropped");
    assert.ok(reopened.takeCorruptRows() >= 2, "corrupt rows are flagged, not silently skipped");
    // Clear, then re-apply the same cache by value: rows must be written
    // again, not diffed away against a stale pre-clear baseline.
    reopened.clear();
    const stats = reopened.apply(cache(), { byValue: true });
    assert.ok(stats.written > 0);
    assert.deepEqual(reopened.load().conversations.map((c) => c.id).sort(), ["t1", "t2"]);
  } finally {
    reopened.close();
  }
});

test("changesets carry only changed rows: unchanged 0, one message 1, meta-only 1", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase, MailWriteBaseline, changesetRowCount } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-changeset-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const baseline = new MailWriteBaseline();
    const original = cache();

    // First write has no baseline, so it is a full apply.
    const first = baseline.prepare(original);
    assert.equal(first.kind, "full");
    if (first.kind === "full") db.apply(structuredClone(first.cache), { byValue: true });

    // Unchanged cache: 0 rows cross, 0 rows written.
    const unchanged = baseline.prepare(original);
    assert.equal(unchanged.kind, "changeset");
    if (unchanged.kind === "changeset") {
      assert.equal(changesetRowCount(unchanged.changeset), 0);
      assert.deepEqual(db.applyChangeset(structuredClone(unchanged.changeset)), { written: 0, deleted: 0 });
    }

    // A thread dropped from memory (spilled/unloaded) is not a deletion.
    const unloaded = { ...original, messages: { t1: original.messages.t1! } };
    const unloadedWrite = baseline.prepare(unloaded);
    assert.equal(unloadedWrite.kind, "changeset");
    if (unloadedWrite.kind === "changeset") assert.equal(changesetRowCount(unloadedWrite.changeset), 0);
    // The baseline forgets unloaded threads (holding their rows would defeat
    // the spill), so a reload that bypasses adoptThread resends them — one
    // row here — while the adopt path (covered below) makes it free.
    const reloadedWrite = baseline.prepare(original);
    assert.equal(reloadedWrite.kind, "changeset");
    if (reloadedWrite.kind === "changeset") {
      assert.equal(changesetRowCount(reloadedWrite.changeset), 1);
      db.applyChangeset(structuredClone(reloadedWrite.changeset));
    }

    // One changed message in one thread: exactly 1 row.
    const edited: MailCache = {
      ...original,
      messages: {
        ...original.messages,
        t1: [{ ...original.messages.t1![0]!, body: "changed" }, original.messages.t1![1]!],
      },
    };
    const editWrite = baseline.prepare(edited);
    assert.equal(editWrite.kind, "changeset");
    if (editWrite.kind === "changeset") {
      assert.equal(changesetRowCount(editWrite.changeset), 1);
      assert.equal(editWrite.changeset.messages.length, 1);
      assert.deepEqual(db.applyChangeset(structuredClone(editWrite.changeset)), { written: 1, deleted: 0 });
    }
    assert.equal(db.readThread("t1")[0]?.body, "changed");

    // Meta-only change: 1 meta row, nothing else.
    const metaOnly = { ...edited, historyID: "51" };
    const metaWrite = baseline.prepare(metaOnly);
    assert.equal(metaWrite.kind, "changeset");
    if (metaWrite.kind === "changeset") {
      assert.equal(changesetRowCount(metaWrite.changeset), 1);
      assert.deepEqual(metaWrite.changeset.meta, [{ key: "historyID", value: "51" }]);
      assert.deepEqual(db.applyChangeset(structuredClone(metaWrite.changeset)), { written: 1, deleted: 0 });
    }
    assert.equal(db.load().historyID, "51");

    // Reordering messages sends position moves, not bodies.
    const swapped: MailCache = {
      ...metaOnly,
      messages: { ...metaOnly.messages, t1: [metaOnly.messages.t1![1]!, metaOnly.messages.t1![0]!] },
    };
    const swapWrite = baseline.prepare(swapped);
    assert.equal(swapWrite.kind, "changeset");
    if (swapWrite.kind === "changeset") {
      assert.equal(swapWrite.changeset.messages.length, 0);
      assert.equal(swapWrite.changeset.messagePos.length, 2);
      assert.deepEqual(db.applyChangeset(structuredClone(swapWrite.changeset)), { written: 2, deleted: 0 });
    }
    assert.deepEqual(db.readThread("t1").map((item) => item.id), ["m2", "m1"]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("changeset deletions: person, message, conversation, and orphan thread", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase, MailWriteBaseline, changesetRowCount } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-changeset-del-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const baseline = new MailWriteBaseline();
    const original = cache();
    const first = baseline.prepare(original);
    if (first.kind === "full") db.apply(structuredClone(first.cache), { byValue: true });

    // An orphan message thread (rows with no conversation) is dropped whole.
    const withOrphan: MailCache = {
      ...original,
      messages: { ...original.messages, orphan: [message("mo", "orphan")] },
    };
    const orphanAdd = baseline.prepare(withOrphan);
    if (orphanAdd.kind === "changeset") db.applyChangeset(structuredClone(orphanAdd.changeset));
    assert.equal(db.readThread("orphan").length, 1);
    const orphanDrop = baseline.prepare(original);
    assert.equal(orphanDrop.kind, "changeset");
    if (orphanDrop.kind === "changeset") {
      assert.deepEqual(orphanDrop.changeset.deleteMessageThreads, ["orphan"]);
      assert.deepEqual(db.applyChangeset(structuredClone(orphanDrop.changeset)), { written: 0, deleted: 1 });
    }
    assert.equal(db.readThread("orphan").length, 0);

    // Delete a person, one message, and a whole conversation (with order).
    const removed: MailCache = {
      ...original,
      people: {},
      conversations: original.conversations.filter((item) => item.id !== "t2"),
      messages: { t1: [original.messages.t1![0]!] },
    };
    const deleteWrite = baseline.prepare(removed);
    assert.equal(deleteWrite.kind, "changeset");
    if (deleteWrite.kind === "changeset") {
      assert.deepEqual(deleteWrite.changeset.deletePeople, ["a@x.com"]);
      assert.deepEqual(deleteWrite.changeset.deleteConversations, ["t2"]);
      assert.deepEqual(deleteWrite.changeset.deleteMessages, [{ conversationID: "t1", id: "m2" }]);
      assert.deepEqual(deleteWrite.changeset.order, ["t1"]);
      assert.equal(changesetRowCount(deleteWrite.changeset), 4);
      // Deleted on disk: person + m2 + (t2 conversation + its message m3).
      assert.deepEqual(db.applyChangeset(structuredClone(deleteWrite.changeset)), { written: 1, deleted: 4 });
    }
    const loaded = db.load();
    assert.deepEqual(loaded.conversations.map((item) => item.id), ["t1"]);
    assert.deepEqual(Object.keys(loaded.people), []);
    assert.deepEqual(db.readThread("t1").map((item) => item.id), ["m1"]);
    assert.equal(db.readThread("t2").length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("baseline reset forces a full write; spill/adopt patch the baseline", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase, MailWriteBaseline, changesetRowCount } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-baseline-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const baseline = new MailWriteBaseline();
    const original = cache();
    assert.equal(baseline.known, false);
    const first = baseline.prepare(original);
    assert.equal(first.kind, "full");
    if (first.kind === "full") db.apply(structuredClone(first.cache), { byValue: true });
    assert.equal(baseline.known, true);

    // After clear/failure/refresh the baseline is unknown: full again, even
    // for a cache identical to the one before the reset.
    baseline.invalidate();
    assert.equal(baseline.known, false);
    const afterReset = baseline.prepare(original);
    assert.equal(afterReset.kind, "full");
    if (afterReset.kind === "full") db.apply(structuredClone(afterReset.cache), { byValue: true });

    // A fallback full write re-baselines without going through prepare().
    baseline.invalidate();
    db.apply(structuredClone(original), { byValue: true });
    baseline.noteFullWrite(original);
    const afterFallback = baseline.prepare(original);
    assert.equal(afterFallback.kind, "changeset");
    if (afterFallback.kind === "changeset") assert.equal(changesetRowCount(afterFallback.changeset), 0);

    // Spill: rows written outside a cache apply are not resent.
    const spilled = [message("m1", "t1", "spilled"), original.messages.t1![1]!];
    db.writeThread("t1", spilled);
    baseline.adoptThread("t1", spilled);
    const afterSpill = baseline.prepare({ ...original, messages: { ...original.messages, t1: spilled } });
    assert.equal(afterSpill.kind, "changeset");
    if (afterSpill.kind === "changeset") assert.equal(changesetRowCount(afterSpill.changeset), 0);

    // Adopt from disk: only edits on top of the stored rows are sent.
    const stored = db.readThread("t2");
    baseline.adoptThread("t2", stored);
    const adopted = baseline.prepare({
      ...original,
      messages: { t1: spilled, t2: [{ ...stored[0]!, body: "edited after adopt" }] },
    });
    assert.equal(adopted.kind, "changeset");
    if (adopted.kind === "changeset") {
      assert.equal(changesetRowCount(adopted.changeset), 1);
      db.applyChangeset(structuredClone(adopted.changeset));
    }
    assert.equal(db.readThread("t2")[0]?.body, "edited after adopt");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a full apply after changesets diffs against disk, not a stale snapshot", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase, MailWriteBaseline } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-changeset-full-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const baseline = new MailWriteBaseline();
    const original = cache();
    const first = baseline.prepare(original);
    if (first.kind === "full") db.apply(structuredClone(first.cache), { byValue: true });

    const edited: MailCache = {
      ...original,
      historyID: "99",
      messages: { ...original.messages, t1: [{ ...original.messages.t1![0]!, body: "v2" }, original.messages.t1![1]!] },
    };
    const editWrite = baseline.prepare(edited);
    if (editWrite.kind === "changeset") db.applyChangeset(structuredClone(editWrite.changeset));
    assert.equal(db.readThread("t1")[0]?.body, "v2");

    // Full apply of the edited state writes nothing: the changeset already
    // landed and the worker baseline knows it.
    assert.equal(db.apply(structuredClone(edited), { byValue: true }).written, 0);

    // Full apply reverting to the original must rewrite the message and the
    // history id, not skip them as "already stored" from before the changeset.
    const reverted = db.apply(structuredClone(original), { byValue: true });
    assert.equal(reverted.written, 2);
    assert.equal(db.readThread("t1")[0]?.body, "hello");
    assert.equal(db.load().historyID, "50");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("one changed row in a large mailbox is a one-row changeset", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailWriteBaseline, changesetRowCount } = await import("./mailDb.js");
  const conversations: Conversation[] = [];
  const messages: MailCache["messages"] = {};
  const people: MailCache["people"] = {};
  for (let i = 0; i < 200; i += 1) {
    const id = `t${i}`;
    conversations.push(conversation(id));
    messages[id] = Array.from({ length: 5 }, (_, j) => message(`m${i}-${j}`, id, `body ${i} ${j}`));
    people[`p${i}@x.com`] = person(`p${i}@x.com`);
  }
  const large: MailCache = { ...cache(), conversations, messages, people };
  const baseline = new MailWriteBaseline();
  assert.equal(baseline.prepare(large).kind, "full");

  const unchanged = baseline.prepare(large);
  assert.equal(unchanged.kind, "changeset");
  if (unchanged.kind === "changeset") assert.equal(changesetRowCount(unchanged.changeset), 0);

  const edited: MailCache = {
    ...large,
    messages: {
      ...large.messages,
      t137: large.messages.t137!.map((item, index) => (index === 2 ? { ...item, body: "edited" } : item)),
    },
  };
  const editWrite = baseline.prepare(edited);
  assert.equal(editWrite.kind, "changeset");
  if (editWrite.kind === "changeset") {
    // 200 conversations + 1,000 messages + 200 people on disk; 1 row crosses.
    assert.equal(changesetRowCount(editWrite.changeset), 1);
    assert.equal(editWrite.changeset.messages[0]?.message.body, "edited");
  }
});

test("action-queue writes commit at synchronous=FULL and restore NORMAL", { skip: sqliteOk ? false : "node:sqlite is not in this Node" }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-mail-full-"));
  const db = MailDatabase.open(path.join(dir, "mail.sqlite"));
  try {
    const raw = (db as unknown as { db: { prepare(sql: string): { get(): Record<string, unknown> } } }).db;
    const synchronous = () => Number(Object.values(raw.prepare("PRAGMA synchronous").get())[0]);
    assert.equal(synchronous(), 1, "cache traffic runs NORMAL (1)");
    db.replaceActionPayloads("send", [{ id: "m1", state: "sending" }]);
    assert.deepEqual(db.loadActionPayloads("send"), [{ id: "m1", state: "sending" }]);
    assert.equal(synchronous(), 1, "FULL is scoped to the action-queue commit");
    // The FULL commit must be visible to a fresh connection (WAL tail synced).
    const again = MailDatabase.open(path.join(dir, "mail.sqlite"));
    try {
      assert.deepEqual(again.loadActionPayloads("send"), [{ id: "m1", state: "sending" }]);
    } finally {
      again.close();
    }
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
