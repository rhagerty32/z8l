/** Search index schema (plan §3). A separate file per account; mail.sqlite is never touched. */

import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 3;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS docs (
  id              INTEGER PRIMARY KEY,
  account_id      TEXT NOT NULL,
  gmail_thread_id TEXT NOT NULL,
  gmail_message_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  source_type     TEXT NOT NULL CHECK (source_type IN ('email','attachment')),
  attachment_hash TEXT,
  part_id         TEXT NOT NULL DEFAULT '',
  filename        TEXT,
  mime_type       TEXT,
  from_addr       TEXT NOT NULL DEFAULT '',
  from_name       TEXT NOT NULL DEFAULT '',
  to_addrs        TEXT NOT NULL DEFAULT '',
  participants    TEXT NOT NULL DEFAULT '',
  subject         TEXT NOT NULL DEFAULT '',
  sent_at         INTEGER NOT NULL,
  label_ids       TEXT NOT NULL DEFAULT '',
  label_names     TEXT NOT NULL DEFAULT '',
  mailbox         TEXT NOT NULL,
  has_attachment  INTEGER NOT NULL DEFAULT 0,
  file_types      TEXT NOT NULL DEFAULT '',
  automated       INTEGER NOT NULL DEFAULT 0,
  content_sha     TEXT NOT NULL,
  indexed_at      INTEGER NOT NULL,
  UNIQUE (gmail_message_id, source_type, part_id)
);
CREATE INDEX IF NOT EXISTS docs_thread  ON docs(gmail_thread_id);
CREATE INDEX IF NOT EXISTS docs_sent    ON docs(sent_at DESC);
CREATE INDEX IF NOT EXISTS docs_from    ON docs(from_addr);
CREATE INDEX IF NOT EXISTS docs_mailbox ON docs(mailbox);
CREATE INDEX IF NOT EXISTS docs_hash    ON docs(attachment_hash);

CREATE TABLE IF NOT EXISTS chunks (
  id          INTEGER PRIMARY KEY,
  doc_id      INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL,
  thread_id   TEXT NOT NULL,
  message_id  TEXT NOT NULL,
  account_id  TEXT NOT NULL,
  source_type TEXT NOT NULL,
  attachment_hash TEXT,
  subject     TEXT NOT NULL,
  participants TEXT NOT NULL,
  filename    TEXT NOT NULL DEFAULT '',
  clean_text  TEXT NOT NULL,
  embed_header TEXT NOT NULL DEFAULT '',
  sent_at     INTEGER NOT NULL,
  text_sha    TEXT NOT NULL,
  UNIQUE (doc_id, ordinal)
);
CREATE INDEX IF NOT EXISTS chunks_thread ON chunks(thread_id);
CREATE INDEX IF NOT EXISTS chunks_textsha ON chunks(text_sha);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);
-- Newest-first walk for the missing-vector backfill (only chunks lacking the
-- active model's vector embed, newest mail first).
CREATE INDEX IF NOT EXISTS chunks_sent ON chunks(sent_at DESC, id DESC);

-- One row per (model, chunk): every embedding model the user has enabled keeps
-- its own vectors, so toggling the Labs larger model never discards the other
-- model's work. Keyed model-first so loading the active model's vectors (and
-- counting its coverage) is one sequential range; the chunk_id index serves
-- the ON DELETE CASCADE from chunks. Sparse by construction: a model the user
-- never enabled costs nothing, and a future model needs no schema change.
CREATE TABLE IF NOT EXISTS chunk_vectors (
  model_id TEXT NOT NULL,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  vector   BLOB NOT NULL,
  PRIMARY KEY (model_id, chunk_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS chunk_vectors_chunk ON chunk_vectors(chunk_id);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  subject, participants, filename, clean_text,
  content='chunks', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2',
  prefix='2 3'
);
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, subject, participants, filename, clean_text)
  VALUES (new.id, new.subject, new.participants, new.filename, new.clean_text);
END;
CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, subject, participants, filename, clean_text)
  VALUES ('delete', old.id, old.subject, old.participants, old.filename, old.clean_text);
END;
CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE OF subject, participants, filename, clean_text ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, subject, participants, filename, clean_text)
  VALUES ('delete', old.id, old.subject, old.participants, old.filename, old.clean_text);
  INSERT INTO chunks_fts(rowid, subject, participants, filename, clean_text)
  VALUES (new.id, new.subject, new.participants, new.filename, new.clean_text);
END;

CREATE TABLE IF NOT EXISTS attachments_indexed (
  sha256       TEXT PRIMARY KEY,
  byte_count   INTEGER NOT NULL,
  mime_type    TEXT,
  status       TEXT NOT NULL CHECK (status IN ('ok','empty','too_large','password','corrupt','unsupported','error')),
  text_chars   INTEGER NOT NULL DEFAULT 0,
  canonical_doc_id INTEGER REFERENCES docs(id) ON DELETE SET NULL,
  extracted_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS indexed_messages (
  gmail_message_id TEXT PRIMARY KEY,
  gmail_thread_id  TEXT NOT NULL,
  indexed_at       INTEGER NOT NULL,
  history_id       TEXT
);
CREATE INDEX IF NOT EXISTS indexed_messages_thread ON indexed_messages(gmail_thread_id);

-- Local-only search click feedback (never leaves this Mac): which result
-- was opened for which query, feeding bounded ranking boosts.
CREATE TABLE IF NOT EXISTS search_clicks (
  id              INTEGER PRIMARY KEY,
  query_norm      TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  gmail_thread_id TEXT NOT NULL,
  from_addr       TEXT NOT NULL DEFAULT '',
  rank            INTEGER NOT NULL,
  clicked_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS search_clicks_thread ON search_clicks(gmail_thread_id);
CREATE INDEX IF NOT EXISTS search_clicks_from   ON search_clicks(from_addr);

CREATE TABLE IF NOT EXISTS index_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

/**
 * Create the current schema and migrate a pre-v3 index in place. Before v3 a
 * chunk carried a single `vector`/`model_id` pair, and switching models nulled
 * every foreign vector; v3 moves that pair into `chunk_vectors` keyed by its
 * model, preserving every stored vector byte-for-byte, then drops the legacy
 * columns. No chunk is re-embedded by the upgrade.
 *
 * Idempotent and transactional: the caller wraps this in one transaction, a
 * re-run after success finds no legacy columns and only re-asserts the
 * `IF NOT EXISTS` DDL, and `INSERT OR IGNORE` never overwrites a vector row
 * that already exists. A legacy row with a vector but no model_id (never
 * written by the indexer, and unusable — the query engine only loads vectors
 * for a named model) is dropped with the columns, so that chunk simply joins
 * the missing-only backfill for whichever model is active.
 */
export function applySchema(db: DatabaseSync): void {
  const legacy = tableColumns(db, "chunks");
  const hasLegacyVector = legacy.has("vector") && legacy.has("model_id");
  db.exec(SCHEMA_SQL);
  if (!hasLegacyVector) return;
  db.exec(
    `INSERT OR IGNORE INTO chunk_vectors (model_id, chunk_id, vector)
     SELECT model_id, id, vector FROM chunks WHERE vector IS NOT NULL AND model_id IS NOT NULL`,
  );
  // The partial index references the legacy column; DROP COLUMN refuses while it exists.
  db.exec("DROP INDEX IF EXISTS chunks_unembedded");
  db.exec("ALTER TABLE chunks DROP COLUMN vector");
  db.exec("ALTER TABLE chunks DROP COLUMN model_id");
}
