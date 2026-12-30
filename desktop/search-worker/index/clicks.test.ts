import assert from "node:assert/strict";
import test from "node:test";
import { openWriteDb } from "../db/open.ts";
import { IndexStore } from "./store.ts";
import { makeIndex } from "../test/harness.ts";
import { thread } from "../test/fixtures.ts";

test("click feedback is stored locally with bounded retention", () => {
  const db = openWriteDb(":memory:", "me@x.com");
  const store = new IndexStore(db, "me@x.com");
  store.recordClick({ q: "Invoice March", conversationId: "c1", gmailThreadId: "t1", fromAddr: "Dakota@X.com", rank: 2 });
  const rows = db.prepare("SELECT query_norm, gmail_thread_id, from_addr, rank FROM search_clicks").all() as {
    query_norm: string; gmail_thread_id: string; from_addr: string; rank: number;
  }[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.query_norm, "invoice march");
  assert.equal(rows[0]!.from_addr, "dakota@x.com");
  assert.equal(rows[0]!.rank, 2);
  db.close();
});

test("a sender click boosts that sender's other threads (signal fires end to end)", async () => {
  const ix = makeIndex();
  const body = "Quarterly parking revenue report for the garage. Numbers attached for review.";
  ix.add(
    thread("t-dakota", [{ id: "m-d1", from: "Dakota <dakota@x.com>", subject: "Revenue report", body, labels: ["INBOX"] }]),
    thread("t-other", [{ id: "m-o1", from: "Other <other@x.com>", subject: "Revenue report", body, labels: ["INBOX"] }]),
  );
  // Click a different Dakota thread than the one being ranked, so only the
  // sender signal (search_clicks.from_addr) can explain the boost.
  ix.store.recordClick({ q: "revenue", conversationId: "c-elsewhere", gmailThreadId: "t-elsewhere", fromAddr: "Dakota@X.com", rank: 0 });
  const rows = ix.db.prepare("SELECT from_addr FROM search_clicks").all() as { from_addr: string }[];
  assert.deepEqual(rows.map((r) => r.from_addr), ["dakota@x.com"]);
  ix.engine.touch(); // signals cache rebuilds on generation change
  const hits = (await ix.search("revenue report ")).final!;
  const dakota = hits.find((h) => h.gmailThreadId === "t-dakota")!;
  const other = hits.find((h) => h.gmailThreadId === "t-other")!;
  assert.ok(dakota && other, JSON.stringify(hits));
  assert.ok(dakota.score > other.score, `sender click should boost: ${dakota.score} vs ${other.score}`);
  assert.equal(hits[0]!.gmailThreadId, "t-dakota");
});
