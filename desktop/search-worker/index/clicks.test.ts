import assert from "node:assert/strict";
import test from "node:test";
import { openWriteDb } from "../db/open.ts";
import { IndexStore } from "./store.ts";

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
