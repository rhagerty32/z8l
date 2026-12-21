import type { DatabaseSync } from "node:sqlite";

/**
 * Apple Intelligence summary cache in mail.sqlite. One row per thread, plus one
 * row per individually summarized message (message_id = '' is the whole thread).
 * A row is only served while its content_hash still matches the hash of the
 * current summary input, so new mail in a thread invalidates the cached
 * summary without any explicit eviction. Rows live outside the message JSON,
 * so the 7-day body cull and re-syncs never wipe them.
 */
export const SUMMARY_SCHEMA = `
CREATE TABLE IF NOT EXISTS ai_summaries (
  conversation_id TEXT NOT NULL,
  message_id TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  summary TEXT NOT NULL,
  key_points TEXT NOT NULL DEFAULT '[]', -- legacy: summaries are 1-2 lines, no bullets; column kept for existing DBs
  model TEXT NOT NULL DEFAULT 'apple-intelligence',
  generated_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, message_id)
);
`;

export type StoredSummary = {
  conversationID: string;
  /** Empty string for a whole-thread summary. */
  messageID: string;
  contentHash: string;
  summary: string;
  model: string;
  generatedAt: number;
};

type SummaryRow = {
  conversation_id: string;
  message_id: string;
  content_hash: string;
  summary: string;
  model: string;
  generated_at: number;
};

export class SummaryStore {
  constructor(private readonly db: DatabaseSync) {}

  get(conversationID: string, messageID = ""): StoredSummary | null {
    const row = this.db
      .prepare(
        `SELECT conversation_id, message_id, content_hash, summary, model, generated_at
         FROM ai_summaries WHERE conversation_id = ? AND message_id = ?`,
      )
      .get(conversationID, messageID) as SummaryRow | undefined;
    if (!row) return null;
    return {
      conversationID: row.conversation_id,
      messageID: row.message_id,
      contentHash: row.content_hash,
      summary: row.summary,
      model: row.model,
      generatedAt: row.generated_at,
    };
  }

  put(row: StoredSummary): void {
    this.db
      .prepare(
        `INSERT INTO ai_summaries (conversation_id, message_id, content_hash, summary, key_points, model, generated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, message_id) DO UPDATE SET
           content_hash = excluded.content_hash, summary = excluded.summary,
           key_points = excluded.key_points, model = excluded.model,
           generated_at = excluded.generated_at`,
      )
      .run(
        row.conversationID,
        row.messageID,
        row.contentHash,
        row.summary,
        "[]",
        row.model,
        row.generatedAt,
      );
  }

  /** A deleted conversation takes its summaries with it. */
  dropConversation(conversationID: string): void {
    this.db.prepare(`DELETE FROM ai_summaries WHERE conversation_id = ?`).run(conversationID);
  }
}
