import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { EmailDoc, LabelNames, ThreadDocs } from "./emailChunks.ts";
import { labelFields, sha256 } from "./emailChunks.ts";
import { chunkText, cleanText } from "./chunker.ts";
import { fileTypesField } from "./fileTypes.ts";
import { blobFromInt8 } from "../query/vectors.ts";
import { MODEL_ID } from "../embed/model.ts";
import { readState, writeState } from "../db/state.ts";

export type WriteResult = {
  /** Chunk ids removed (their vectors must leave the query thread's matrix). */
  removedChunkIds: number[];
  /** Chunk ids added or replaced that still need a vector. */
  addedChunkIds: number[];
  /** Chunk ids that got a vector copied from a near-duplicate. */
  vectorChunkIds: number[];
};

function emptyResult(): WriteResult {
  return { removedChunkIds: [], addedChunkIds: [], vectorChunkIds: [] };
}

function merge(into: WriteResult, from: WriteResult): void {
  into.removedChunkIds.push(...from.removedChunkIds);
  into.addedChunkIds.push(...from.addedChunkIds);
  into.vectorChunkIds.push(...from.vectorChunkIds);
}

export type AttachmentStatus = "ok" | "empty" | "too_large" | "password" | "corrupt" | "unsupported" | "error";

/** The indexer's single writer. Every public method is one small transaction. */
export class IndexStore {
  readonly db: DatabaseSync;
  readonly accountId: string;
  /**
   * The active embedding model. New vectors are written under this id only;
   * vectors stored under other models are kept untouched, so switching back
   * is instant when that model's coverage is already complete. The inactive
   * model is never backfilled eagerly (that would double embedding CPU for a
   * model the user may never re-enable) — when it becomes active again, the
   * embed loop fills only its missing chunks, newest first.
   */
  readonly modelId: string;

  constructor(db: DatabaseSync, accountId: string, modelId: string = MODEL_ID) {
    this.db = db;
    this.accountId = accountId;
    this.modelId = modelId;
  }

  /** Local-only click feedback for ranking. Bounded retention: newest 5,000 clicks. */
  recordClick(click: { q: string; conversationId: string; gmailThreadId: string; fromAddr?: string; rank: number }): void {
    this.db
      .prepare(
        "INSERT INTO search_clicks (query_norm, conversation_id, gmail_thread_id, from_addr, rank, clicked_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        click.q.trim().toLowerCase().slice(0, 200),
        click.conversationId,
        click.gmailThreadId,
        (click.fromAddr ?? "").toLowerCase(),
        Math.max(0, Math.floor(click.rank)),
        Date.now(),
      );
    this.db.exec(
      "DELETE FROM search_clicks WHERE id NOT IN (SELECT id FROM search_clicks ORDER BY clicked_at DESC LIMIT 5000)",
    );
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Already rolled back.
      }
      throw error;
    }
  }

  private chunkIdsForDocs(where: string, ...params: SQLInputValue[]): number[] {
    const rows = this.db.prepare(`SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE ${where}`).all(...params) as { id: number }[];
    return rows.map((row) => Number(row.id));
  }

  /** Replace what the index holds for one thread with what Gmail just returned. */
  upsertThread(thread: ThreadDocs): WriteResult {
    return this.tx(() => {
      const result = emptyResult();
      const keep = new Set(thread.docs.map((doc) => doc.gmailMessageId));
      // Messages gone from the thread (deleted forever) or now skipped (became a draft) leave the index.
      const existing = this.db
        .prepare("SELECT DISTINCT gmail_message_id FROM docs WHERE gmail_thread_id = ?")
        .all(thread.gmailThreadId) as { gmail_message_id: string }[];
      for (const row of existing) {
        if (!keep.has(row.gmail_message_id)) merge(result, this.deleteMessageInTx(row.gmail_message_id));
      }
      for (const doc of thread.docs) merge(result, this.upsertEmailDoc(doc));
      const now = Date.now();
      const mark = this.db.prepare(
        `INSERT INTO indexed_messages (gmail_message_id, gmail_thread_id, indexed_at) VALUES (?, ?, ?)
         ON CONFLICT(gmail_message_id) DO UPDATE SET gmail_thread_id = excluded.gmail_thread_id, indexed_at = excluded.indexed_at`,
      );
      for (const id of thread.messageIds) mark.run(id, thread.gmailThreadId, now);
      this.db
        .prepare(
          `DELETE FROM indexed_messages WHERE gmail_thread_id = ? AND gmail_message_id NOT IN (SELECT value FROM json_each(?))`,
        )
        .run(thread.gmailThreadId, JSON.stringify(thread.messageIds));
      return result;
    });
  }

  private upsertEmailDoc(doc: EmailDoc): WriteResult {
    const result = emptyResult();
    const now = Date.now();
    const current = this.db
      .prepare("SELECT id, content_sha FROM docs WHERE gmail_message_id = ? AND source_type = 'email' AND part_id = ''")
      .get(doc.gmailMessageId) as { id: number; content_sha: string } | undefined;
    if (current && current.content_sha === doc.contentSha) {
      // Same text: only metadata (labels, mailbox) moves. No re-chunk, no re-embed.
      this.db
        .prepare(
          `UPDATE docs SET label_ids = ?, label_names = ?, mailbox = ?, automated = ?, sent_at = ?, indexed_at = ? WHERE id = ?`,
        )
        .run(doc.labelIds, doc.labelNames, doc.mailbox, doc.automated ? 1 : 0, doc.sentAt, now, current.id);
      this.syncAttachmentDocMeta(doc.gmailMessageId, doc);
      return result;
    }
    if (current) {
      result.removedChunkIds.push(...this.chunkIdsForDocs("d.id = ?", current.id));
      this.db.prepare("DELETE FROM docs WHERE id = ?").run(current.id);
    }
    const info = this.db
      .prepare(
        `INSERT INTO docs (account_id, gmail_thread_id, gmail_message_id, conversation_id, source_type, part_id,
           from_addr, from_name, to_addrs, participants, subject, sent_at, label_ids, label_names, mailbox,
           has_attachment, file_types, automated, content_sha, indexed_at)
         VALUES (?, ?, ?, ?, 'email', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.accountId,
        doc.gmailThreadId,
        doc.gmailMessageId,
        doc.conversationId,
        doc.fromAddr,
        doc.fromName,
        doc.toAddrs,
        doc.participants,
        doc.subject,
        doc.sentAt,
        doc.labelIds,
        doc.labelNames,
        doc.mailbox,
        doc.hasAttachment ? 1 : 0,
        doc.fileTypes,
        doc.automated ? 1 : 0,
        doc.contentSha,
        now,
      );
    const docId = Number(info.lastInsertRowid);
    merge(
      result,
      this.insertChunks(docId, {
        threadId: doc.gmailThreadId,
        messageId: doc.gmailMessageId,
        sourceType: "email",
        attachmentHash: null,
        subject: doc.subject,
        participants: doc.participants,
        filename: doc.filenames,
        sentAt: doc.sentAt,
        automated: doc.automated,
        chunks: doc.chunks,
      }),
    );
    this.syncAttachmentDocMeta(doc.gmailMessageId, doc);
    return result;
  }

  /** Attachment docs share their message's labels and mailbox so filters treat them alike. */
  private syncAttachmentDocMeta(gmailMessageId: string, doc: Pick<EmailDoc, "labelIds" | "labelNames" | "mailbox">): void {
    this.db
      .prepare(`UPDATE docs SET label_ids = ?, label_names = ?, mailbox = ? WHERE gmail_message_id = ? AND source_type = 'attachment'`)
      .run(doc.labelIds, doc.labelNames, doc.mailbox, gmailMessageId);
  }

  /**
   * Chunk ids sort by send time (seconds × 1024 + a free slot), so FTS5 can walk the newest
   * matches first in rowid order and the exact stage ranks a bounded, most-recent candidate set
   * (see `exactChunks`). Ids stay below 2^53. A full second (1024 chunks) falls back to SQLite's
   * own next id.
   */
  private recencyId(sentAt: number): number | null {
    const base = Math.max(0, Math.floor((Number(sentAt) || 0) / 1000)) * 1024;
    const row = this.db.prepare("SELECT MAX(id) AS m FROM chunks WHERE id >= ? AND id < ?").get(base, base + 1024) as { m: number | null };
    const next = row.m === null ? base : Number(row.m) + 1;
    return next < base + 1024 ? next : null;
  }

  private insertChunks(
    docId: number,
    input: {
      threadId: string;
      messageId: string;
      sourceType: "email" | "attachment";
      attachmentHash: string | null;
      subject: string;
      participants: string;
      filename: string;
      sentAt: number;
      automated: boolean;
      chunks: { text: string; header: string }[];
    },
  ): WriteResult {
    const result = emptyResult();
    const insert = this.db.prepare(
      `INSERT INTO chunks (id, doc_id, ordinal, thread_id, message_id, account_id, source_type, attachment_hash, subject,
         participants, filename, clean_text, embed_header, sent_at, text_sha)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertVector = this.db.prepare(
      "INSERT OR IGNORE INTO chunk_vectors (model_id, chunk_id, vector) VALUES (?, ?, ?)",
    );
    const twin = this.db.prepare(
      `SELECT v.vector AS vector FROM chunks c
       JOIN chunk_vectors v ON v.chunk_id = c.id AND v.model_id = ?
       WHERE c.text_sha = ? LIMIT 1`,
    );
    input.chunks.forEach((chunk, ordinal) => {
      const textSha = sha256(`${chunk.header}\n${chunk.text}`);
      // Near-duplicates from automated senders (newsletters, alerts) reuse the vector instead of re-embedding.
      const copy = input.automated ? (twin.get(this.modelId, textSha) as { vector: Uint8Array } | undefined) : undefined;
      const info = insert.run(
        this.recencyId(input.sentAt),
        docId,
        ordinal,
        input.threadId,
        input.messageId,
        this.accountId,
        input.sourceType,
        input.attachmentHash,
        input.subject,
        input.participants,
        input.filename,
        chunk.text,
        chunk.header,
        input.sentAt,
        textSha,
      );
      const id = Number(info.lastInsertRowid);
      if (copy) {
        insertVector.run(this.modelId, id, copy.vector);
        result.vectorChunkIds.push(id);
      } else result.addedChunkIds.push(id);
    });
    return result;
  }

  private deleteMessageInTx(gmailMessageId: string): WriteResult {
    const result = emptyResult();
    result.removedChunkIds.push(...this.chunkIdsForDocs("d.gmail_message_id = ?", gmailMessageId));
    this.db.prepare("DELETE FROM docs WHERE gmail_message_id = ?").run(gmailMessageId);
    this.db.prepare("DELETE FROM indexed_messages WHERE gmail_message_id = ?").run(gmailMessageId);
    return result;
  }

  deleteMessages(ids: string[]): WriteResult {
    return this.tx(() => {
      const result = emptyResult();
      for (const id of ids) merge(result, this.deleteMessageInTx(id));
      return result;
    });
  }

  deleteThreads(ids: string[]): WriteResult {
    return this.tx(() => {
      const result = emptyResult();
      for (const id of ids) {
        result.removedChunkIds.push(...this.chunkIdsForDocs("d.gmail_thread_id = ?", id));
        this.db.prepare("DELETE FROM docs WHERE gmail_thread_id = ?").run(id);
        this.db.prepare("DELETE FROM indexed_messages WHERE gmail_thread_id = ?").run(id);
      }
      return result;
    });
  }

  /**
   * Storage-threshold prune (issue #138): drop a thread's docs, chunks,
   * vectors, and FTS rows, but keep its indexed_messages rows. Those rows
   * are the tombstone that stops backfill re-adding a pruned thread;
   * opening it re-indexes through the live path. VACUUM so the bytes
   * actually leave the disk — deleting rows alone does not shrink the file.
   */
  pruneThreads(ids: string[]): WriteResult {
    const result = this.tx(() => {
      const out = emptyResult();
      for (const id of ids) {
        out.removedChunkIds.push(...this.chunkIdsForDocs("d.gmail_thread_id = ?", id));
        this.db.prepare("DELETE FROM docs WHERE gmail_thread_id = ?").run(id);
      }
      return out;
    });
    if (result.removedChunkIds.length > 0) {
      try {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
      } catch {
        /* rows are gone; the next prune retries the vacuum */
      }
    }
    return result;
  }

  /** Label changes from history. Trash and spam are label changes, so restore just flips them back. Returns false when unknown. */
  applyLabels(gmailMessageId: string, add: string[], remove: string[], names: LabelNames): boolean {
    return this.tx(() => {
      const row = this.db
        .prepare("SELECT label_ids FROM docs WHERE gmail_message_id = ? AND source_type = 'email' LIMIT 1")
        .get(gmailMessageId) as { label_ids: string } | undefined;
      if (!row) return false;
      const set = new Set(row.label_ids.split(" ").filter(Boolean));
      for (const id of add) set.add(id);
      for (const id of remove) set.delete(id);
      const fields = labelFields([...set], names);
      this.db
        .prepare("UPDATE docs SET label_ids = ?, label_names = ?, mailbox = ? WHERE gmail_message_id = ?")
        .run(fields.labelIds, fields.labelNames, fields.mailbox, gmailMessageId);
      return true;
    });
  }

  isMessageIndexed(gmailMessageId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM indexed_messages WHERE gmail_message_id = ?").get(gmailMessageId));
  }

  /** Thread ids from a backfill page the index has never seen. */
  missingThreads(ids: string[]): string[] {
    if (ids.length === 0) return [];
    const rows = this.db
      .prepare("SELECT DISTINCT gmail_thread_id FROM indexed_messages WHERE gmail_thread_id IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(ids)) as { gmail_thread_id: string }[];
    const have = new Set(rows.map((row) => row.gmail_thread_id));
    return ids.filter((id) => !have.has(id));
  }

  allThreadIds(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT gmail_thread_id FROM indexed_messages").all() as { gmail_thread_id: string }[];
    return rows.map((row) => row.gmail_thread_id);
  }

  // ---- attachments ----

  attachmentDocExists(gmailMessageId: string, partId: string): boolean {
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM docs WHERE gmail_message_id = ? AND source_type = 'attachment' AND part_id = ?")
        .get(gmailMessageId, partId),
    );
  }

  attachmentStatus(sha: string): { status: AttachmentStatus; canonicalDocId: number | null } | null {
    const row = this.db.prepare("SELECT status, canonical_doc_id FROM attachments_indexed WHERE sha256 = ?").get(sha) as
      | { status: AttachmentStatus; canonical_doc_id: number | null }
      | undefined;
    return row ? { status: row.status, canonicalDocId: row.canonical_doc_id === null ? null : Number(row.canonical_doc_id) } : null;
  }

  private parentEmailDoc(gmailMessageId: string) {
    return this.db
      .prepare(
        `SELECT gmail_thread_id, conversation_id, from_addr, from_name, to_addrs, participants, subject, sent_at,
           label_ids, label_names, mailbox, automated FROM docs WHERE gmail_message_id = ? AND source_type = 'email' LIMIT 1`,
      )
      .get(gmailMessageId) as
      | {
          gmail_thread_id: string;
          conversation_id: string;
          from_addr: string;
          from_name: string;
          to_addrs: string;
          participants: string;
          subject: string;
          sent_at: number;
          label_ids: string;
          label_names: string;
          mailbox: string;
          automated: number;
        }
      | undefined;
  }

  private insertAttachmentDoc(
    gmailMessageId: string,
    partId: string,
    filename: string,
    mimeType: string,
    sha: string,
    contentSha: string,
  ): { docId: number; parent: NonNullable<ReturnType<IndexStore["parentEmailDoc"]>> } | null {
    const parent = this.parentEmailDoc(gmailMessageId);
    if (!parent) return null;
    this.db.prepare("DELETE FROM docs WHERE gmail_message_id = ? AND source_type = 'attachment' AND part_id = ?").run(gmailMessageId, partId);
    const info = this.db
      .prepare(
        `INSERT INTO docs (account_id, gmail_thread_id, gmail_message_id, conversation_id, source_type, attachment_hash, part_id,
           filename, mime_type, from_addr, from_name, to_addrs, participants, subject, sent_at, label_ids, label_names, mailbox,
           has_attachment, file_types, automated, content_sha, indexed_at)
         VALUES (?, ?, ?, ?, 'attachment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        this.accountId,
        parent.gmail_thread_id,
        gmailMessageId,
        parent.conversation_id,
        sha,
        partId,
        filename,
        mimeType,
        parent.from_addr,
        parent.from_name,
        parent.to_addrs,
        parent.participants,
        parent.subject,
        parent.sent_at,
        parent.label_ids,
        parent.label_names,
        parent.mailbox,
        fileTypesField([{ filename }]),
        parent.automated,
        contentSha,
        Date.now(),
      );
    return { docId: Number(info.lastInsertRowid), parent };
  }

  /** A file seen before (same SHA-256): new doc row, chunks and vectors copied from the canonical doc. */
  copyAttachment(gmailMessageId: string, partId: string, filename: string, mimeType: string, sha: string): WriteResult | null {
    return this.tx(() => {
      const status = this.attachmentStatus(sha);
      if (!status || status.status !== "ok" || status.canonicalDocId === null) return null;
      const canonical = this.db.prepare("SELECT content_sha FROM docs WHERE id = ?").get(status.canonicalDocId) as
        | { content_sha: string }
        | undefined;
      if (!canonical) return null;
      const made = this.insertAttachmentDoc(gmailMessageId, partId, filename, mimeType, sha, canonical.content_sha);
      if (!made) return null;
      const result = emptyResult();
      const source = this.db
        .prepare("SELECT id, ordinal, clean_text, text_sha FROM chunks WHERE doc_id = ? ORDER BY ordinal")
        .all(status.canonicalDocId) as { id: number; ordinal: number; clean_text: string; text_sha: string }[];
      const sourceVectors = this.db.prepare("SELECT model_id, vector FROM chunk_vectors WHERE chunk_id = ?");
      const insert = this.db.prepare(
        `INSERT INTO chunks (id, doc_id, ordinal, thread_id, message_id, account_id, source_type, attachment_hash, subject,
           participants, filename, clean_text, embed_header, sent_at, text_sha)
         VALUES (?, ?, ?, ?, ?, ?, 'attachment', ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertVector = this.db.prepare(
        "INSERT OR IGNORE INTO chunk_vectors (model_id, chunk_id, vector) VALUES (?, ?, ?)",
      );
      for (const chunk of source) {
        const info = insert.run(
          this.recencyId(made.parent.sent_at),
          made.docId,
          chunk.ordinal,
          made.parent.gmail_thread_id,
          gmailMessageId,
          this.accountId,
          sha,
          made.parent.subject,
          made.parent.participants,
          filename,
          chunk.clean_text,
          attachmentHeader(filename, made.parent.subject, made.parent.sent_at),
          made.parent.sent_at,
          chunk.text_sha,
        );
        const id = Number(info.lastInsertRowid);
        // Identical file content: copy every model's vector from the canonical
        // chunk (free, no embedding), preserving coverage for both models.
        // Only the active model's vector counts as ready; without it the chunk
        // still joins the missing-only embed queue.
        let activeReady = false;
        const vectors = sourceVectors.all(chunk.id) as { model_id: string; vector: Uint8Array }[];
        for (const row of vectors) {
          insertVector.run(row.model_id, id, row.vector);
          if (row.model_id === this.modelId) activeReady = true;
        }
        if (activeReady) result.vectorChunkIds.push(id);
        else result.addedChunkIds.push(id);
      }
      return result;
    });
  }

  /** First time this file content is seen: store the extraction outcome and, when there is text, its chunks. */
  addExtractedAttachment(input: {
    gmailMessageId: string;
    partId: string;
    filename: string;
    mimeType: string;
    sha: string;
    byteCount: number;
    status: AttachmentStatus;
    text: string;
  }): WriteResult {
    return this.tx(() => {
      const result = emptyResult();
      let canonical: number | null = null;
      const text = cleanText(input.text, 2_000_000);
      if (input.status === "ok" && text) {
        const made = this.insertAttachmentDoc(input.gmailMessageId, input.partId, input.filename, input.mimeType, input.sha, sha256(text));
        if (made) {
          canonical = made.docId;
          const header = attachmentHeader(input.filename, made.parent.subject, made.parent.sent_at);
          merge(
            result,
            this.insertChunks(made.docId, {
              threadId: made.parent.gmail_thread_id,
              messageId: input.gmailMessageId,
              sourceType: "attachment",
              attachmentHash: input.sha,
              subject: made.parent.subject,
              participants: made.parent.participants,
              filename: input.filename,
              sentAt: made.parent.sent_at,
              automated: false,
              chunks: chunkText(text).map((chunk) => ({ text: chunk, header })),
            }),
          );
        }
      }
      this.db
        .prepare(
          `INSERT INTO attachments_indexed (sha256, byte_count, mime_type, status, text_chars, canonical_doc_id, extracted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sha256) DO UPDATE SET status = excluded.status, text_chars = excluded.text_chars,
             canonical_doc_id = COALESCE(excluded.canonical_doc_id, attachments_indexed.canonical_doc_id), extracted_at = excluded.extracted_at`,
        )
        .run(input.sha, input.byteCount, input.mimeType, input.status === "ok" && !text ? "empty" : input.status, text.length, canonical, Date.now());
      return result;
    });
  }

  // ---- embeddings ----

  /**
   * Chunks missing the active model's vector, newest first. This is the whole
   * backfill policy: after a model switch it returns only the chunks that
   * model has never embedded (none, if it ran before), and FTS search works
   * throughout while the embed loop drains it.
   */
  unembedded(limit: number): { id: number; text: string }[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.embed_header, c.clean_text FROM chunks c
         LEFT JOIN chunk_vectors v ON v.chunk_id = c.id AND v.model_id = ?
         WHERE v.chunk_id IS NULL
         ORDER BY c.sent_at DESC, c.id DESC LIMIT ?`,
      )
      .all(this.modelId, limit) as { id: number; embed_header: string; clean_text: string }[];
    return rows.map((row) => ({ id: Number(row.id), text: row.embed_header ? `${row.embed_header}\n${row.clean_text}` : row.clean_text }));
  }

  setVectors(items: { id: number; vector: Int8Array }[]): number[] {
    return this.tx(() => {
      // INSERT..SELECT so a chunk deleted while its batch was embedding is
      // skipped instead of tripping the foreign key, and OR IGNORE so an
      // existing vector for this model is never overwritten.
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO chunk_vectors (model_id, chunk_id, vector)
         SELECT ?, id, ? FROM chunks WHERE id = ?`,
      );
      const done: number[] = [];
      for (const item of items) {
        const info = insert.run(this.modelId, blobFromInt8(item.vector), item.id);
        if (Number(info.changes) > 0) done.push(item.id);
      }
      return done;
    });
  }

  /** Stored vector rows per model id, for coverage checks and diagnostics. */
  vectorCountsByModel(): Record<string, number> {
    const rows = this.db
      .prepare("SELECT model_id, COUNT(*) AS n FROM chunk_vectors GROUP BY model_id")
      .all() as { model_id: string; n: number }[];
    return Object.fromEntries(rows.map((row) => [row.model_id, Number(row.n)]));
  }

  counts(): { threadsIndexed: number; chunksTotal: number; chunksEmbedded: number } {
    const threads = this.db.prepare("SELECT COUNT(DISTINCT gmail_thread_id) AS n FROM indexed_messages").get() as { n: number };
    const total = this.db.prepare("SELECT COUNT(*) AS n FROM chunks").get() as { n: number };
    // Embedded means "has the active model's vector": after a switch to a
    // model with partial coverage the progress honestly shows what is left,
    // even though the other model's vectors are still on disk.
    const embedded = this.db
      .prepare("SELECT COUNT(*) AS n FROM chunk_vectors WHERE model_id = ?")
      .get(this.modelId) as { n: number };
    return { threadsIndexed: Number(threads.n), chunksTotal: Number(total.n), chunksEmbedded: Number(embedded.n) };
  }

  state(key: string): string | null {
    return readState(this.db, key);
  }

  setState(values: Record<string, string | undefined>): void {
    this.tx(() => writeState(this.db, values));
  }
}

export function attachmentHeader(filename: string, subject: string, sentAt: number): string {
  const day = Number.isFinite(sentAt) && sentAt > 0 ? new Date(sentAt).toISOString().slice(0, 10) : "";
  return [filename, subject, day].filter(Boolean).join(" · ");
}
