/** Search index schema (plan §3). A separate file per account; mail.sqlite is never touched. */

export const SCHEMA_VERSION = 2;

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
  vector      BLOB,
  model_id    TEXT,
  text_sha    TEXT NOT NULL,
  UNIQUE (doc_id, ordinal)
);
CREATE INDEX IF NOT EXISTS chunks_unembedded ON chunks(id) WHERE vector IS NULL;
CREATE INDEX IF NOT EXISTS chunks_thread ON chunks(thread_id);
CREATE INDEX IF NOT EXISTS chunks_textsha ON chunks(text_sha);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);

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
