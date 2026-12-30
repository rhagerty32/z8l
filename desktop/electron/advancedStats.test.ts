import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { computeAdvancedStats } from "./advancedStats.js";
import { readNerdCounters, recordInboxDay, recordNerdEvent, recordNerdLatency } from "./nerdCounters.js";

function fixtureDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-nerd-"));
  const db = new DatabaseSync(path.join(dir, "mail.sqlite"));
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE messages (conversation_id TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (conversation_id, id));
    CREATE TABLE ai_summaries (conversation_id TEXT, message_id TEXT, content_hash TEXT, summary TEXT, key_points TEXT, model TEXT, generated_at INTEGER);
    CREATE TABLE attachment_hashes (gmail_message_id TEXT, part_key TEXT, sha256 TEXT, byte_count INTEGER, mime_type TEXT, hashed_at INTEGER);
    CREATE TABLE calendar_invites (gmail_message_id TEXT PRIMARY KEY);
    CREATE TABLE action_queue (bucket TEXT, id TEXT, seq INTEGER, json TEXT);
  `);
  db.prepare("INSERT INTO meta VALUES ('account', ?)").run(
    JSON.stringify({ email: "me@example.com", selfEmails: [] }),
  );
  const conv = db.prepare("INSERT INTO conversations VALUES (?, ?)");
  conv.run("c1", JSON.stringify({ mailbox: "inbox", inboxTab: "primary", unread: true }));
  conv.run("c2", JSON.stringify({ mailbox: "archive", inboxTab: null, unread: false }));
  const msg = db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?)");
  const at = (iso: string) => iso;
  msg.run("c1", "m1", 0, JSON.stringify({ from: "Ada <ada@example.com>", sentAt: at("2026-12-29T10:00:00Z"), unread: true }));
  msg.run("c1", "m2", 1, JSON.stringify({ from: "me@example.com", fromSelf: true, sentAt: at("2026-12-29T10:30:00Z") }));
  msg.run("c1", "m3", 2, JSON.stringify({ from: "ada@example.com", sentAt: at("2026-12-29T12:30:00Z") }));
  msg.run("c2", "m4", 0, JSON.stringify({ from: "ada@example.com", sentAt: at("2026-12-01T10:00:00Z") }));
  // 40 days later: a new conversation, not a reply.
  msg.run("c2", "m5", 1, JSON.stringify({ from: "me@example.com", fromSelf: true, sentAt: at("2027-01-10T10:00:00Z") }));
  db.prepare("INSERT INTO ai_summaries VALUES ('c1','', 'h', 'short summary', '[]', 'apple-intelligence', ?)").run(
    Date.parse("2026-12-29T11:00:00Z"),
  );
  db.prepare("INSERT INTO attachment_hashes VALUES ('g1','p1','sha-a',1000,'application/pdf',0)").run();
  db.prepare("INSERT INTO attachment_hashes VALUES ('g2','p1','sha-a',1000,'application/pdf',0)").run();
  db.prepare("INSERT INTO action_queue VALUES ('send','s1',0,?)").run(JSON.stringify({ state: "queued" }));
  db.prepare("INSERT INTO action_queue VALUES ('send','s2',1,?)").run(JSON.stringify({ state: "failed" }));
  db.close();
  return dir;
}

test("advanced stats pair replies, count inbox, and dedupe attachments", () => {
  const dir = fixtureDir();
  const now = Date.parse("2026-12-30T12:00:00Z");
  recordNerdEvent(dir, "send_enqueued", 4, now);
  recordNerdEvent(dir, "send_undone", 1, now);
  recordNerdLatency(dir, "send_buffer_ms", 5_400, now);
  recordInboxDay(dir, 3, 1, now - 86_400_000);
  recordInboxDay(dir, 0, 0, now);
  const stats = computeAdvancedStats({ userDataDir: dir, accountEmail: "me@example.com", now });
  assert.equal(stats.response.replies, 1);
  assert.equal(stats.response.medianMs, 30 * 60_000);
  assert.equal(stats.response.theirReplies, 1);
  assert.equal(stats.response.theirMedianMs, 2 * 3_600_000);
  assert.equal(stats.response.inboxThreads, 1);
  assert.equal(stats.response.unreadMessages, 1);
  assert.equal(stats.response.oldestUnreadAt, Date.parse("2026-12-29T10:00:00Z"));
  assert.equal(stats.response.zero.currentStreak, 1);
  assert.equal(stats.response.zero.recordedDays, 2);
  assert.equal(stats.ai.summaries, 1);
  assert.equal(stats.storage.attachments.dedupeSavedBytes, 1000);
  assert.equal(stats.sending.sentTotal, 2);
  assert.equal(stats.sending.queuedNow, 1);
  assert.equal(stats.sending.failedNow, 1);
  assert.equal(stats.sending.undoPct, 25);
  assert.equal(stats.sending.bufferLatency?.count, 1);
  assert.ok(stats.storage.totalBytes > 0);
  assert.equal(stats.search.clicks, 0);
});

test("nerd counters are allowlisted and keep the day's lowest inbox", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-nerd-counters-"));
  const now = Date.parse("2026-12-30T12:00:00");
  recordNerdEvent(dir, "search_query", 2, now);
  // @ts-expect-error free-form events must never be recorded
  recordNerdEvent(dir, "someone@example.com", 5, now);
  recordInboxDay(dir, 5, 2, now);
  recordInboxDay(dir, 0, 0, now + 1000);
  recordInboxDay(dir, 4, 1, now + 2000);
  const counters = readNerdCounters(dir, now);
  assert.equal(counters.totals.search_query, 2);
  assert.equal(Object.keys(counters.totals).length, 1);
  assert.equal(Object.values(counters.inboxDays)[0]?.inbox, 0);
});
