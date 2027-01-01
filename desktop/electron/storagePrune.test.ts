import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  measureCacheUsage,
  normalizeStoragePruneSettings,
  planPrune,
  pruneProtection,
  pruneSearchIndexFile,
  pruneUnreferencedBlobs,
  readStoragePruneReport,
  readStoragePruneSettings,
  referencedBlobNames,
  searchBytesByThread,
  thresholdBytes,
  writeStoragePruneReport,
  writeStoragePruneSettings,
  type PruneCandidate,
} from "./storagePrune.js";
import type { Conversation, GmailLabel, Message } from "./types.js";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "z8l-storage-prune-"));
}

function conversation(patch: Partial<Conversation> = {}): Conversation {
  return {
    id: "c1",
    accountID: "me@example.com",
    mailbox: "archive",
    inboxTab: null,
    subject: "Old mail",
    participantEmails: ["a@example.com"],
    lastMessageAt: new Date(NOW - 365 * DAY).toISOString(),
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: "g1",
    ...patch,
  };
}

function message(patch: Partial<Message> = {}): Message {
  return {
    id: "m1",
    conversationID: "c1",
    from: "a@example.com",
    sentAt: new Date(NOW - 365 * DAY).toISOString(),
    body: "hello",
    recipientEmails: ["me@example.com"],
    attachments: [],
    ...patch,
  };
}

test("settings default off and clamp the threshold (issue #138)", () => {
  assert.deepEqual(normalizeStoragePruneSettings(undefined), { enabled: false, thresholdGB: 5 });
  assert.deepEqual(normalizeStoragePruneSettings({ enabled: true, thresholdGB: 0.01 }), {
    enabled: true,
    thresholdGB: 0.5,
  });
  assert.deepEqual(normalizeStoragePruneSettings({ enabled: "yes", thresholdGB: 10_000 }), {
    enabled: false,
    thresholdGB: 100,
  });
  assert.equal(thresholdBytes({ enabled: true, thresholdGB: 1 }), 1024 * 1024 * 1024);
});

test("settings persist in prefs.json without clobbering other keys", () => {
  const dir = tmpDir();
  const prefs = path.join(dir, "prefs.json");
  fs.writeFileSync(prefs, JSON.stringify({ appIcon: "dark", shortcuts: { a: 1 } }));
  writeStoragePruneSettings(prefs, { enabled: true, thresholdGB: 2 });
  assert.deepEqual(readStoragePruneSettings(prefs), { enabled: true, thresholdGB: 2 });
  const raw = JSON.parse(fs.readFileSync(prefs, "utf8")) as Record<string, unknown>;
  assert.equal(raw.appIcon, "dark");
  assert.deepEqual(raw.shortcuts, { a: 1 });
  assert.deepEqual(readStoragePruneSettings(path.join(dir, "missing.json")), { enabled: false, thresholdGB: 5 });
});

test("protected threads are never pruned; ordinary old mail is", () => {
  const labels = new Map<string, GmailLabel>([
    ["L-todo", { id: "L-todo", name: "z8l/To do", type: "user" }],
    ["L-snooze", { id: "L-snooze", name: "z8l/Snoozed", type: "user" }],
  ]);
  const keep = new Set<string>();
  const check = (c: Conversation, msgs: Message[] = [message()]) => pruneProtection(c, msgs, labels, keep, NOW);
  assert.equal(check(conversation()), null);
  assert.equal(check(conversation({ pinnedAt: new Date(NOW).toISOString() })), "pinned");
  assert.equal(check(conversation({ unread: true })), "unread");
  assert.equal(check(conversation({ mailbox: "drafts" })), "draft");
  assert.equal(check(conversation({ hasDraft: true })), "draft");
  assert.equal(check(conversation({ hasScheduled: true })), "scheduled send");
  assert.equal(check(conversation({ userLabelIDs: ["L-todo"] })), "to do");
  assert.equal(check(conversation({ userLabelIDs: ["L-snooze"] })), "snoozed");
  assert.equal(check(conversation(), [message({ isDraft: true })]), "draft");
  assert.equal(check(conversation(), [message({ scheduleId: "s1" })]), "scheduled send");
  assert.equal(check(conversation(), [message({ unread: true })]), "unread");
  // Waiting: my newest message inside 14 days. Older than that is prunable.
  assert.equal(
    check(conversation(), [message({ fromSelf: true, sentAt: new Date(NOW - 2 * DAY).toISOString() })]),
    "waiting on a reply",
  );
  assert.equal(
    check(conversation(), [message({ fromSelf: true, sentAt: new Date(NOW - 30 * DAY).toISOString() })]),
    null,
  );
  assert.equal(pruneProtection(conversation(), [message()], labels, new Set(["c1"]), NOW), "open this session");
});

test("plan is oldest first, largest within a day, starred last, and stops at the excess", () => {
  const cand = (id: string, ageDays: number, bytes: number, tier: 0 | 1 = 0): PruneCandidate => ({
    conversationID: id,
    gmailThreadID: `g-${id}`,
    lastMessageAtMs: NOW - ageDays * DAY,
    bytes,
    tier,
  });
  const candidates = [
    cand("young-big", 10, 10_000),
    cand("old-small", 400, 100),
    cand("old-big", 400, 900),
    cand("oldest-starred", 900, 50_000, 1),
    cand("mid", 100, 500),
  ];
  const plan = planPrune(candidates, 1_200);
  assert.deepEqual(
    plan.threads.map((t) => t.conversationID),
    ["old-big", "old-small", "mid"],
  );
  assert.equal(plan.estimatedBytes, 1_500);
  // Starred only once ordinary mail cannot cover the excess.
  const deep = planPrune(candidates, 60_000);
  assert.equal(deep.threads[deep.threads.length - 1]!.conversationID, "oldest-starred");
  // Batch cap bounds one background pass.
  assert.equal(planPrune(candidates, 60_000, 2).threads.length, 2);
  assert.deepEqual(planPrune(candidates, 0).threads, []);
});

test("cache usage counts mail, search, blobs, and caches — not models", () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, "mail.sqlite"), Buffer.alloc(1000));
  fs.writeFileSync(path.join(dir, "mail.sqlite-wal"), Buffer.alloc(100));
  fs.mkdirSync(path.join(dir, "search"));
  fs.writeFileSync(path.join(dir, "search", "index-x.sqlite"), Buffer.alloc(2000));
  fs.mkdirSync(path.join(dir, "blobs"));
  fs.writeFileSync(path.join(dir, "blobs", "a.png"), Buffer.alloc(300));
  fs.mkdirSync(path.join(dir, "models", "big"), { recursive: true });
  fs.writeFileSync(path.join(dir, "models", "big", "model.bin"), Buffer.alloc(999_999));
  const usage = measureCacheUsage(dir);
  assert.equal(usage.totalBytes, 3400);
});

test("search prune deletes docs, keeps tombstones, and shrinks the file", () => {
  const dir = tmpDir();
  const file = path.join(dir, "index-test.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE docs (id INTEGER PRIMARY KEY, gmail_thread_id TEXT, gmail_message_id TEXT);
    CREATE TABLE chunks (id INTEGER PRIMARY KEY, doc_id INTEGER REFERENCES docs(id) ON DELETE CASCADE,
      thread_id TEXT, clean_text TEXT, embed_header TEXT, subject TEXT, participants TEXT);
    CREATE TABLE chunk_vectors (model_id TEXT, chunk_id INTEGER REFERENCES chunks(id) ON DELETE CASCADE, vector BLOB);
    CREATE TABLE indexed_messages (gmail_message_id TEXT PRIMARY KEY, gmail_thread_id TEXT);
  `);
  const big = "x".repeat(200_000);
  db.prepare("INSERT INTO docs VALUES (1, 'g-old', 'm-old'), (2, 'g-new', 'm-new')").run();
  db.prepare("INSERT INTO chunks VALUES (1, 1, 'g-old', ?, '', '', ''), (2, 2, 'g-new', 'small', '', '', '')").run(big);
  db.prepare("INSERT INTO chunk_vectors VALUES ('m', 1, zeroblob(50000))").run();
  db.prepare("INSERT INTO indexed_messages VALUES ('m-old', 'g-old'), ('m-new', 'g-new')").run();
  db.close();
  const before = fs.statSync(file).size;

  const bytes = searchBytesByThread(file);
  assert.ok((bytes.get("g-old") ?? 0) > 240_000);
  assert.equal(pruneSearchIndexFile(file, ["g-old"]), 1);

  const check = new DatabaseSync(file, { readOnly: true });
  const docs = check.prepare("SELECT gmail_thread_id FROM docs").all() as { gmail_thread_id: string }[];
  assert.deepEqual(docs.map((d) => d.gmail_thread_id), ["g-new"]);
  const tombstones = check.prepare("SELECT gmail_message_id FROM indexed_messages ORDER BY 1").all() as {
    gmail_message_id: string;
  }[];
  assert.deepEqual(tombstones.map((t) => t.gmail_message_id), ["m-new", "m-old"]);
  check.close();
  assert.ok(fs.statSync(file).size < before, "VACUUM reclaimed the pruned bytes on disk");
});

test("unreferenced blobs go oldest first; referenced blobs never do", () => {
  const dir = tmpDir();
  const referencedName = `${"a".repeat(64)}.png`;
  const staleName = `${"b".repeat(64)}.png`;
  const newerStaleName = `${"c".repeat(64)}.jpg`;
  fs.writeFileSync(path.join(dir, referencedName), Buffer.alloc(500));
  fs.writeFileSync(path.join(dir, staleName), Buffer.alloc(400));
  fs.writeFileSync(path.join(dir, newerStaleName), Buffer.alloc(400));
  fs.writeFileSync(path.join(dir, "not-a-blob.txt"), Buffer.alloc(400));
  const old = new Date(NOW - 10 * DAY);
  fs.utimesSync(path.join(dir, staleName), old, old);

  const names = referencedBlobNames([[message({ htmlBody: `<img src="z8l-blob://local/${referencedName}">` })]]);
  assert.deepEqual([...names], [referencedName]);

  const result = pruneUnreferencedBlobs(dir, names, 400);
  assert.deepEqual(result, { files: 1, bytes: 400 });
  assert.equal(fs.existsSync(path.join(dir, staleName)), false, "oldest unreferenced blob went first");
  assert.equal(fs.existsSync(path.join(dir, referencedName)), true);
  assert.equal(fs.existsSync(path.join(dir, newerStaleName)), true, "stopped once the excess was covered");
  assert.equal(fs.existsSync(path.join(dir, "not-a-blob.txt")), true);
});

test("prune report round-trips for the quiet settings line", () => {
  const dir = tmpDir();
  assert.equal(readStoragePruneReport(dir), null);
  const report = {
    at: NOW,
    thresholdBytes: 1000,
    beforeBytes: 5000,
    afterBytes: 900,
    prunedBytes: 4200,
    threads: 12,
    cutoffAt: NOW - 365 * DAY,
    exhausted: false,
  };
  writeStoragePruneReport(dir, report);
  assert.deepEqual(readStoragePruneReport(dir), report);
});
