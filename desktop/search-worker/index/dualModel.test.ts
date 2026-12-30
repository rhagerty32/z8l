import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openWriteDb } from "../db/open.ts";
import { readState } from "../db/state.ts";
import { LARGE_MODEL, SMALL_MODEL, type ModelSpec } from "../embed/model.ts";
import { QueryEngine } from "../query/engine.ts";
import { ACCOUNT, thread } from "../test/fixtures.ts";
import { LABELS, makeIndex } from "../test/harness.ts";
import { threadToDocs } from "./emailChunks.ts";
import { IndexStore } from "./store.ts";

/**
 * Dual-model vectors: both embedding models keep their own rows in
 * chunk_vectors, so toggling the Labs larger model never re-embeds chunks the
 * other model already covered. A fake embedder counts every document it is
 * asked to embed — that count is the regression metric for the old behaviour,
 * where a switch nulled every foreign vector and re-embedded the mailbox.
 */

function fakeVector(text: string, dims: number): Int8Array {
  const vector = new Int8Array(dims);
  const lower = text.toLowerCase();
  // Synonyms share a basis dimension, so "profit" can find "revenue" by meaning.
  if (/revenue|profit/.test(lower)) vector[0] = 127;
  else if (/lunch|friday/.test(lower)) vector[1] = 127;
  else if (/camera|hardware/.test(lower)) vector[2] = 127;
  else vector[3] = 127;
  return vector;
}

class CountingEmbedder {
  calls = 0;
  texts: string[] = [];
  readonly spec: ModelSpec;
  constructor(spec: ModelSpec) {
    this.spec = spec;
  }
  async embedDocuments(texts: string[]): Promise<Int8Array[]> {
    this.calls += 1;
    this.texts.push(...texts);
    return texts.map((text) => fakeVector(text, this.spec.dims));
  }
  async embedQuery(text: string): Promise<Int8Array> {
    return fakeVector(text, this.spec.dims);
  }
}

/** The indexer embed loop in miniature: drain missing chunks, newest first. */
async function drainEmbeds(store: IndexStore, embedder: CountingEmbedder): Promise<number> {
  let embedded = 0;
  for (;;) {
    const batch = store.unembedded(2);
    if (batch.length === 0) return embedded;
    const vectors = await embedder.embedDocuments(batch.map((item) => item.text));
    embedded += store.setVectors(batch.map((item, i) => ({ id: item.id, vector: vectors[i]! }))).length;
  }
}

function corpus() {
  return [
    thread("t-rev", [{ id: "m-rev", from: "Carly <carly@epgs.com>", subject: "EPGS fees", body: "We want to revisit the revenue share before we sign.", labels: ["INBOX"], date: "Tue, 1 Dec 2026 10:00:00 -0700" }]),
    thread("t-lunch", [{ id: "m-lunch", from: "Sam <sam@x.com>", subject: "Lunch Friday", body: "Want to grab lunch Friday at noon?", labels: ["INBOX"], date: "Wed, 2 Dec 2026 10:00:00 -0700" }]),
    thread("t-cam", [{ id: "m-cam", from: "Sales <sales@cams.com>", subject: "Hardware quote", body: "Attached is the hardware quote for 4 cameras.", labels: ["INBOX"], date: "Thu, 3 Dec 2026 10:00:00 -0700" }]),
  ];
}

async function searchWith(db: DatabaseSync, spec: ModelSpec, q: string): Promise<string[]> {
  const engine = new QueryEngine(db, [ACCOUNT], { dims: spec.dims, modelId: spec.id });
  engine.embedder = new CountingEmbedder(spec);
  engine.loadAllVectors();
  const hits: string[] = [];
  await engine.run(q, {
    emit: (stage, stageHits) => {
      if (stage === "final") hits.push(...stageHits.map((hit) => hit.gmailThreadId));
    },
  });
  return hits;
}

test("toggling models both ways re-embeds nothing once both have coverage", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  const total = ix.store.counts().chunksTotal;
  assert.ok(total >= 3);

  // Default small model embeds the mailbox.
  const small = new CountingEmbedder(SMALL_MODEL);
  assert.equal(await drainEmbeds(ix.store, small), total);
  assert.equal(small.texts.length, total);
  assert.deepEqual(ix.store.vectorCountsByModel(), { [SMALL_MODEL.id]: total });

  // Switch to the Labs larger model: only its own (missing) chunks embed,
  // and the small model's vectors stay on disk untouched.
  const baseStore = new IndexStore(ix.db, ACCOUNT, LARGE_MODEL.id);
  assert.equal(baseStore.counts().chunksEmbedded, 0, "base coverage starts empty, honestly reported");
  const base = new CountingEmbedder(LARGE_MODEL);
  assert.equal(await drainEmbeds(baseStore, base), total);
  assert.equal(base.texts.length, total);
  assert.deepEqual(baseStore.vectorCountsByModel(), { [SMALL_MODEL.id]: total, [LARGE_MODEL.id]: total });

  // Switch back to small, then to base again: zero embed calls either way.
  const smallAgain = new CountingEmbedder(SMALL_MODEL);
  assert.equal(await drainEmbeds(ix.store, smallAgain), 0);
  assert.equal(smallAgain.calls, 0, "switching back to small embeds nothing");
  assert.equal(ix.store.counts().chunksEmbedded, total);

  const baseAgain = new CountingEmbedder(LARGE_MODEL);
  assert.equal(await drainEmbeds(baseStore, baseAgain), 0);
  assert.equal(baseAgain.calls, 0, "switching back to base embeds nothing");
  assert.equal(baseStore.counts().chunksEmbedded, total);
});

test("partial coverage after a switch embeds only the missing chunks, newest first", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  await drainEmbeds(ix.store, new CountingEmbedder(SMALL_MODEL));

  // Base becomes active and embeds only the newest chunk before the user
  // switches back (one batch of one, newest-first).
  const baseStore = new IndexStore(ix.db, ACCOUNT, LARGE_MODEL.id);
  const first = baseStore.unembedded(1);
  assert.equal(first.length, 1);
  assert.match(first[0]!.text, /hardware quote/i, "newest chunk (Dec 3) backfills first");
  baseStore.setVectors([{ id: first[0]!.id, vector: fakeVector(first[0]!.text, LARGE_MODEL.dims) }]);

  // New mail arrives while small is active again; it embeds with small only.
  ix.add(thread("t-new", [{ id: "m-new", from: "Sam <sam@x.com>", subject: "Lunch tomorrow", body: "Lunch tomorrow instead?", labels: ["INBOX"], date: "Fri, 4 Dec 2026 10:00:00 -0700" }]));
  const small = new CountingEmbedder(SMALL_MODEL);
  assert.equal(await drainEmbeds(ix.store, small), 1, "only the new chunk embeds under small");
  assert.deepEqual(ix.store.vectorCountsByModel(), {
    [SMALL_MODEL.id]: ix.store.counts().chunksTotal,
    [LARGE_MODEL.id]: 1,
  });

  // Base active again: missing-only, newest first — the Dec 4 chunk, then
  // Dec 2, then Dec 1. The Dec 3 chunk it already has is never re-embedded.
  const missing = baseStore.unembedded(10);
  assert.equal(missing.length, 3);
  assert.match(missing[0]!.text, /tomorrow/i);
  assert.match(missing[1]!.text, /lunch friday/i);
  assert.match(missing[2]!.text, /revenue/i);
  const base = new CountingEmbedder(LARGE_MODEL);
  assert.equal(await drainEmbeds(baseStore, base), 3);
  assert.equal(base.texts.length, 3);
  assert.equal(baseStore.counts().chunksEmbedded, baseStore.counts().chunksTotal);
});

test("new mail embeds with the active model only; the inactive model backfills on switch", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  await drainEmbeds(ix.store, new CountingEmbedder(SMALL_MODEL));
  const baseStore = new IndexStore(ix.db, ACCOUNT, LARGE_MODEL.id);
  await drainEmbeds(baseStore, new CountingEmbedder(LARGE_MODEL));

  // A new thread while base is active gets a base vector and no small vector:
  // no eager dual-embed, so embedding CPU is never doubled for the model the
  // user is not using.
  baseStore.upsertThread(
    threadToDocs(
      thread("t-fresh", [{ id: "m-fresh", from: "Carly <carly@epgs.com>", subject: "Revenue update", body: "The revenue numbers moved.", labels: ["INBOX"], date: "Fri, 4 Dec 2026 10:00:00 -0700" }]),
      ACCOUNT,
      LABELS,
    ),
  );
  const base = new CountingEmbedder(LARGE_MODEL);
  assert.equal(await drainEmbeds(baseStore, base), 1);
  const counts = baseStore.vectorCountsByModel();
  assert.equal(counts[LARGE_MODEL.id], baseStore.counts().chunksTotal);
  assert.equal(counts[SMALL_MODEL.id], baseStore.counts().chunksTotal - 1, "small did not dual-embed the new chunk");

  // Switching back, small embeds exactly that one chunk.
  const small = new CountingEmbedder(SMALL_MODEL);
  assert.equal(await drainEmbeds(ix.store, small), 1);
  assert.match(small.texts[0]!, /revenue numbers/i);
});

test("search uses the active model's vectors only, and FTS works with partial coverage", async () => {
  const ix = makeIndex();
  ix.add(...corpus());
  await drainEmbeds(ix.store, new CountingEmbedder(SMALL_MODEL));

  // "profit" appears nowhere in the corpus; only a semantic hit can find the
  // revenue thread, and each model must find it from its own vectors.
  assert.equal((await searchWith(ix.db, SMALL_MODEL, "profit"))[0], "t-rev");

  // Base has no vectors yet: semantic finds nothing, but exact search is
  // unaffected throughout the backfill.
  const baseEngine = new QueryEngine(ix.db, [ACCOUNT], { dims: LARGE_MODEL.dims, modelId: LARGE_MODEL.id });
  baseEngine.embedder = new CountingEmbedder(LARGE_MODEL);
  assert.equal(baseEngine.loadAllVectors(), 0, "base matrix starts empty, small vectors do not leak in");
  assert.deepEqual(await searchWith(ix.db, LARGE_MODEL, "revenue"), ["t-rev"], "FTS still answers");

  const baseStore = new IndexStore(ix.db, ACCOUNT, LARGE_MODEL.id);
  await drainEmbeds(baseStore, new CountingEmbedder(LARGE_MODEL));
  assert.equal((await searchWith(ix.db, LARGE_MODEL, "profit"))[0], "t-rev", "base finds it from base vectors");
  assert.equal((await searchWith(ix.db, SMALL_MODEL, "profit"))[0], "t-rev", "small still finds it from small vectors");

  // Deleting a thread cascades to both models' vector rows.
  ix.store.deleteThreads(["t-rev"]);
  const counts = ix.store.vectorCountsByModel();
  assert.equal(counts[SMALL_MODEL.id], counts[LARGE_MODEL.id]);
  assert.equal(counts[SMALL_MODEL.id], ix.store.counts().chunksTotal);
});

/** The v2 schema shape for the tables the migration touches (docs/chunks/FTS/state). */
const LEGACY_SCHEMA_SQL = `
CREATE TABLE docs (
  id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, gmail_thread_id TEXT NOT NULL,
  gmail_message_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('email','attachment')),
  attachment_hash TEXT, part_id TEXT NOT NULL DEFAULT '', filename TEXT, mime_type TEXT,
  from_addr TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '',
  to_addrs TEXT NOT NULL DEFAULT '', participants TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '', sent_at INTEGER NOT NULL,
  label_ids TEXT NOT NULL DEFAULT '', label_names TEXT NOT NULL DEFAULT '',
  mailbox TEXT NOT NULL, has_attachment INTEGER NOT NULL DEFAULT 0,
  file_types TEXT NOT NULL DEFAULT '', automated INTEGER NOT NULL DEFAULT 0,
  content_sha TEXT NOT NULL, indexed_at INTEGER NOT NULL,
  UNIQUE (gmail_message_id, source_type, part_id)
);
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL, thread_id TEXT NOT NULL, message_id TEXT NOT NULL,
  account_id TEXT NOT NULL, source_type TEXT NOT NULL, attachment_hash TEXT,
  subject TEXT NOT NULL, participants TEXT NOT NULL, filename TEXT NOT NULL DEFAULT '',
  clean_text TEXT NOT NULL, embed_header TEXT NOT NULL DEFAULT '',
  sent_at INTEGER NOT NULL, vector BLOB, model_id TEXT, text_sha TEXT NOT NULL,
  UNIQUE (doc_id, ordinal)
);
CREATE INDEX chunks_unembedded ON chunks(id) WHERE vector IS NULL;
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  subject, participants, filename, clean_text,
  content='chunks', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2', prefix='2 3'
);
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, subject, participants, filename, clean_text)
  VALUES (new.id, new.subject, new.participants, new.filename, new.clean_text);
END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, subject, participants, filename, clean_text)
  VALUES ('delete', old.id, old.subject, old.participants, old.filename, old.clean_text);
END;
CREATE TRIGGER chunks_au AFTER UPDATE OF subject, participants, filename, clean_text ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, subject, participants, filename, clean_text)
  VALUES ('delete', old.id, old.subject, old.participants, old.filename, old.clean_text);
  INSERT INTO chunks_fts(rowid, subject, participants, filename, clean_text)
  VALUES (new.id, new.subject, new.participants, new.filename, new.clean_text);
END;
CREATE TABLE index_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

function legacyIndexFile(mutate?: (db: DatabaseSync) => void): { dir: string; file: string; smallVector: Uint8Array; baseVector: Uint8Array } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-dual-model-"));
  const file = path.join(dir, "index-abc.sqlite");
  const smallVector = new Uint8Array(fakeVector("revenue", SMALL_MODEL.dims).buffer);
  const baseVector = new Uint8Array(fakeVector("lunch", LARGE_MODEL.dims).buffer);
  const db = new DatabaseSync(file);
  db.exec(LEGACY_SCHEMA_SQL);
  db.prepare(
    `INSERT INTO docs (id, account_id, gmail_thread_id, gmail_message_id, conversation_id, source_type,
       subject, sent_at, mailbox, content_sha, indexed_at)
     VALUES (1, ?, 't-legacy', 'm-legacy', 'c-legacy', 'email', 'Legacy', 1000, 'inbox', 'sha', 1000)`,
  ).run(ACCOUNT);
  const insertChunk = db.prepare(
    `INSERT INTO chunks (id, doc_id, ordinal, thread_id, message_id, account_id, source_type,
       subject, participants, clean_text, sent_at, vector, model_id, text_sha)
     VALUES (?, 1, ?, 't-legacy', 'm-legacy', ?, 'email', 'Legacy', '', ?, ?, ?, ?, ?)`,
  );
  insertChunk.run(11, 0, ACCOUNT, "revenue share legacy", 3000, smallVector, SMALL_MODEL.id, "sha-0");
  insertChunk.run(12, 1, ACCOUNT, "lunch friday legacy", 2000, baseVector, LARGE_MODEL.id, "sha-1");
  insertChunk.run(13, 2, ACCOUNT, "camera hardware legacy", 1000, null, null, "sha-2");
  // A vector with no model was never usable; migration drops it so the chunk
  // joins the missing-only backfill instead of staying stuck forever.
  insertChunk.run(14, 3, ACCOUNT, "orphan vector legacy", 500, smallVector, null, "sha-3");
  db.prepare("INSERT INTO index_state (key, value) VALUES ('schema_version', '2'), ('account_id', ?)").run(ACCOUNT);
  mutate?.(db);
  db.close();
  return { dir, file, smallVector, baseVector };
}

test("migration preserves every legacy vector under its model, with no re-embed", async () => {
  const { dir, file, smallVector, baseVector } = legacyIndexFile();
  try {
    const db = openWriteDb(file, ACCOUNT);
    try {
      assert.equal(readState(db, "schema_version"), "3");
      const columns = (db.prepare("PRAGMA table_info(chunks)").all() as { name: string }[]).map((row) => row.name);
      assert.ok(!columns.includes("vector") && !columns.includes("model_id"), "legacy columns dropped");

      const rows = db
        .prepare("SELECT model_id, chunk_id, vector FROM chunk_vectors ORDER BY chunk_id")
        .all() as { model_id: string; chunk_id: number; vector: Uint8Array }[];
      assert.equal(rows.length, 2, "both usable legacy vectors migrated, orphan dropped");
      assert.equal(rows[0]!.model_id, SMALL_MODEL.id);
      assert.equal(Number(rows[0]!.chunk_id), 11);
      assert.deepEqual(new Uint8Array(rows[0]!.vector), smallVector, "small vector byte-for-byte");
      assert.equal(rows[1]!.model_id, LARGE_MODEL.id);
      assert.equal(Number(rows[1]!.chunk_id), 12);
      assert.deepEqual(new Uint8Array(rows[1]!.vector), baseVector, "base vector byte-for-byte");

      // FTS survived the column drop, and each model only owes its missing chunks.
      const fts = db.prepare("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH 'revenue'").all() as { rowid: number }[];
      assert.deepEqual(fts.map((row) => Number(row.rowid)), [11]);
      const smallStore = new IndexStore(db, ACCOUNT, SMALL_MODEL.id);
      assert.deepEqual(smallStore.unembedded(10).map((item) => item.id), [12, 13, 14], "newest missing first");
      const baseStore = new IndexStore(db, ACCOUNT, LARGE_MODEL.id);
      assert.deepEqual(baseStore.unembedded(10).map((item) => item.id), [11, 13, 14]);
      assert.equal(smallStore.counts().chunksEmbedded, 1);
    } finally {
      db.close();
    }

    // Reopening is a no-op: idempotent, vectors unchanged.
    const reopened = openWriteDb(file, ACCOUNT);
    try {
      const store = new IndexStore(reopened, ACCOUNT, SMALL_MODEL.id);
      assert.deepEqual(store.vectorCountsByModel(), { [SMALL_MODEL.id]: 1, [LARGE_MODEL.id]: 1 });
      assert.equal(readState(reopened, "schema_version"), "3");
    } finally {
      reopened.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed migration rolls back, leaving the legacy index untouched", () => {
  // A chunk_vectors table with the wrong shape makes the copy fail mid-migration.
  const { dir, file } = legacyIndexFile((db) => {
    db.exec("CREATE TABLE chunk_vectors (model_id TEXT)");
  });
  try {
    assert.throws(() => openWriteDb(file, ACCOUNT));
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const columns = (db.prepare("PRAGMA table_info(chunks)").all() as { name: string }[]).map((row) => row.name);
      assert.ok(columns.includes("vector") && columns.includes("model_id"), "legacy columns still there");
      const kept = db.prepare("SELECT COUNT(*) AS n FROM chunks WHERE vector IS NOT NULL").get() as { n: number };
      assert.equal(Number(kept.n), 3, "legacy vectors intact after rollback");
      assert.equal(readState(db, "schema_version"), "2", "version not stamped");
    } finally {
      db.close();
    }
    assert.deepEqual(
      fs.readdirSync(dir).filter((name) => name.includes(".corrupt-")),
      [],
      "a migration failure is not corruption; no quarantine",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
