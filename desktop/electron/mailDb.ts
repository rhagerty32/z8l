import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Account, Conversation, GmailLabel, GmailLabelColor, MailCache, Message, Person } from "./types.js";

/**
 * Local mailbox. One SQLite row per person, thread, and message, plus a few meta
 * keys (account, history id, cursors, label list, thread order). A save writes the
 * rows whose objects changed since the last save, inside one transaction.
 *
 * Identity is the in-memory object from the last load or save. Callers that edit a
 * message replace the object (see applyCidDataToMessages) instead of mutating it.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS people (
  email TEXT PRIMARY KEY,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  conversation_id TEXT NOT NULL,
  id TEXT NOT NULL,
  pos INTEGER NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (conversation_id, id)
);
CREATE TABLE IF NOT EXISTS attachment_hashes (
  gmail_message_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  byte_count INTEGER NOT NULL,
  mime_type TEXT,
  hashed_at INTEGER NOT NULL,
  PRIMARY KEY (gmail_message_id, part_key)
);
CREATE INDEX IF NOT EXISTS attachment_hashes_sha ON attachment_hashes(sha256);
`;

/** SHA-256 of one attachment's decoded bytes, keyed by Gmail message and the part inside it. */
export type AttachmentHashRow = {
  gmailMessageID: string;
  partKey: string;
  sha256: string;
  byteCount: number;
  mimeType?: string | null;
  hashedAt: number;
};

export type MailWriteStats = {
  written: number;
  deleted: number;
};

type MsgSnap = { ref: Message; pos: number };

type Snap = {
  accountJson: string;
  people: Map<string, Person>;
  conversations: Map<string, Conversation>;
  orderKey: string;
  messages: Map<string, Map<string, MsgSnap>>;
  labelsJson: string;
  historyID: string;
  pageCursorsJson: string;
  lastSyncedAt: number | null;
};

const SOURCE = "source";
const CONFIRM_LEGACY = "confirmLegacy";

export function emptyMailCache(): MailCache {
  return {
    account: null,
    people: {},
    conversations: [],
    messages: {},
    gmailLabels: [],
    historyID: "",
    pageCursors: {},
    lastSyncedAt: null,
  };
}

function readCachedLabels(raw: unknown): GmailLabel[] {
  if (!Array.isArray(raw)) return [];
  const labels: GmailLabel[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const value = item as { id?: unknown; name?: unknown; type?: unknown; color?: unknown };
    if (typeof value.id !== "string" || typeof value.name !== "string") continue;
    let color: GmailLabelColor | undefined;
    if (value.color && typeof value.color === "object" && "backgroundColor" in value.color) {
      const pair = value.color as GmailLabelColor;
      if (typeof pair.backgroundColor === "string") {
        color = {
          backgroundColor: pair.backgroundColor,
          textColor: typeof pair.textColor === "string" ? pair.textColor : "#ffffff",
        };
      }
    }
    labels.push({
      id: value.id,
      name: value.name,
      type: typeof value.type === "string" ? value.type : "user",
      color,
    });
  }
  return labels;
}

export function normalizeMailCache(raw: unknown): MailCache {
  const value = raw && typeof raw === "object" ? (raw as Partial<MailCache>) : {};
  const people: MailCache["people"] = {};
  if (value.people && typeof value.people === "object") {
    for (const [email, person] of Object.entries(value.people)) {
      if (person && typeof person === "object") people[email] = person;
    }
  }
  const messages: MailCache["messages"] = {};
  if (value.messages && typeof value.messages === "object") {
    for (const [id, list] of Object.entries(value.messages)) {
      if (Array.isArray(list)) messages[id] = list;
    }
  }
  const pageCursors: Record<string, string> = {};
  if (value.pageCursors && typeof value.pageCursors === "object") {
    for (const [key, cursor] of Object.entries(value.pageCursors)) {
      if (typeof cursor === "string") pageCursors[key] = cursor;
    }
  }
  return {
    account: value.account ?? null,
    people,
    conversations: Array.isArray(value.conversations) ? value.conversations : [],
    messages,
    gmailLabels: readCachedLabels(value.gmailLabels),
    historyID: typeof value.historyID === "string" ? value.historyID : "",
    pageCursors,
    lastSyncedAt: typeof value.lastSyncedAt === "number" && Number.isFinite(value.lastSyncedAt) ? value.lastSyncedAt : null,
  };
}

function indexCache(cache: MailCache): Snap {
  const messages = new Map<string, Map<string, MsgSnap>>();
  for (const [conversationID, list] of Object.entries(cache.messages)) {
    const inner = new Map<string, MsgSnap>();
    list.forEach((message, pos) => inner.set(message.id, { ref: message, pos }));
    messages.set(conversationID, inner);
  }
  return {
    accountJson: JSON.stringify(cache.account),
    people: new Map(Object.entries(cache.people)),
    conversations: new Map(cache.conversations.map((conversation) => [conversation.id, conversation])),
    orderKey: cache.conversations.map((conversation) => conversation.id).join("\0"),
    messages,
    labelsJson: JSON.stringify(cache.gmailLabels),
    historyID: cache.historyID,
    pageCursorsJson: JSON.stringify(cache.pageCursors),
    lastSyncedAt: cache.lastSyncedAt,
  };
}

function restrict(file: string) {
  if (file === ":memory:") return;
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      fs.chmodSync(file + suffix, 0o600);
    } catch {
      /* the wal files appear on the first write */
    }
  }
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export class MailDatabase {
  private readonly db: DatabaseSync;
  private snap: Snap = indexCache(emptyMailCache());
  private readonly upsertMeta;
  private readonly upsertPerson;
  private readonly deletePerson;
  private readonly upsertConversation;
  private readonly deleteConversation;
  private readonly upsertMessage;
  private readonly updateMessagePos;
  private readonly deleteMessage;
  private readonly deleteMessagesFor;

  private constructor(
    private readonly filePath: string,
    db: DatabaseSync,
  ) {
    this.db = db;
    this.upsertMeta = db.prepare(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    this.upsertPerson = db.prepare(
      `INSERT INTO people (email, json) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET json = excluded.json`,
    );
    this.deletePerson = db.prepare(`DELETE FROM people WHERE email = ?`);
    this.upsertConversation = db.prepare(
      `INSERT INTO conversations (id, json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
    );
    this.deleteConversation = db.prepare(`DELETE FROM conversations WHERE id = ?`);
    this.upsertMessage = db.prepare(
      `INSERT INTO messages (conversation_id, id, pos, json) VALUES (?, ?, ?, ?)
       ON CONFLICT(conversation_id, id) DO UPDATE SET pos = excluded.pos, json = excluded.json`,
    );
    this.updateMessagePos = db.prepare(`UPDATE messages SET pos = ? WHERE conversation_id = ? AND id = ?`);
    this.deleteMessage = db.prepare(`DELETE FROM messages WHERE conversation_id = ? AND id = ?`);
    this.deleteMessagesFor = db.prepare(`DELETE FROM messages WHERE conversation_id = ?`);
    this.snap = indexCache(this.readCache());
  }

  static open(filePath: string): MailDatabase {
    if (filePath !== ":memory:") fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const db = new DatabaseSync(filePath);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    db.exec(SCHEMA);
    restrict(filePath);
    return new MailDatabase(filePath, db);
  }

  meta(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string) {
    this.upsertMeta.run(key, value);
  }

  /** True once a save or a JSON import has committed. A leftover mail.json is not read again. */
  isReady(): boolean {
    return this.meta(SOURCE) === "sqlite";
  }

  /** No threads and no history yet, so a leftover mail.json is still the mailbox. */
  isEmpty(): boolean {
    const row = this.db.prepare(`SELECT 1 AS ok FROM conversations LIMIT 1`).get() as { ok: number } | undefined;
    return !row && (this.meta("historyID") ?? "").length === 0;
  }

  markReady(): void {
    if (this.isReady()) return;
    this.setMeta(SOURCE, "sqlite");
    if (this.meta(CONFIRM_LEGACY) === null) this.setMeta(CONFIRM_LEGACY, "0");
  }

  /**
   * Drop the previous launch's JSON backup. If the rename never finished, move the
   * leftover mail.json aside so the launch after that removes it.
   */
  retireLegacy(jsonPath: string, backupPath: string): void {
    if (this.meta(CONFIRM_LEGACY) !== "1") return;
    if (fs.existsSync(backupPath)) {
      fs.rmSync(backupPath, { force: true });
      this.setMeta(CONFIRM_LEGACY, "0");
      restrict(this.filePath);
      return;
    }
    if (fs.existsSync(jsonPath)) {
      fs.renameSync(jsonPath, backupPath);
      return;
    }
    this.setMeta(CONFIRM_LEGACY, "0");
  }

  /** Replace the database with a cache read from mail.json. The caller renames that file after this returns. */
  importCache(cache: MailCache): MailWriteStats {
    const stats = this.apply(cache);
    this.setMeta(SOURCE, "sqlite");
    this.setMeta(CONFIRM_LEGACY, "1");
    restrict(this.filePath);
    return stats;
  }

  load(): MailCache {
    const cache = this.readCache();
    this.snap = indexCache(cache);
    return cache;
  }

  apply(cache: MailCache): MailWriteStats {
    const stats: MailWriteStats = { written: 0, deleted: 0 };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.diffPeople(cache, stats);
      this.diffConversations(cache, stats);
      this.diffMessages(cache, stats);
      this.diffLabels(cache, stats);
      this.diffMeta(cache, stats);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.snap = indexCache(cache);
    restrict(this.filePath);
    return stats;
  }

  /** Remember the content hash of one attachment part. Written when its bytes are fetched, never during sync. */
  putAttachmentHash(row: AttachmentHashRow): void {
    this.db
      .prepare(
        `INSERT INTO attachment_hashes (gmail_message_id, part_key, sha256, byte_count, mime_type, hashed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(gmail_message_id, part_key) DO UPDATE SET
           sha256 = excluded.sha256, byte_count = excluded.byte_count,
           mime_type = excluded.mime_type, hashed_at = excluded.hashed_at`,
      )
      .run(row.gmailMessageID, row.partKey, row.sha256, row.byteCount, row.mimeType ?? null, row.hashedAt);
  }

  attachmentHashes(gmailMessageIDs: string[]): AttachmentHashRow[] {
    const out: AttachmentHashRow[] = [];
    const ids = [...new Set(gmailMessageIDs)];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const rows = this.db
        .prepare(
          `SELECT gmail_message_id, part_key, sha256, byte_count, mime_type, hashed_at
           FROM attachment_hashes WHERE gmail_message_id IN (${chunk.map(() => "?").join(",")})`,
        )
        .all(...chunk) as {
        gmail_message_id: string;
        part_key: string;
        sha256: string;
        byte_count: number;
        mime_type: string | null;
        hashed_at: number;
      }[];
      for (const r of rows) {
        out.push({
          gmailMessageID: r.gmail_message_id,
          partKey: r.part_key,
          sha256: r.sha256,
          byteCount: r.byte_count,
          mimeType: r.mime_type,
          hashedAt: r.hashed_at,
        });
      }
    }
    return out;
  }

  clear(): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        "DELETE FROM messages; DELETE FROM conversations; DELETE FROM people; DELETE FROM attachment_hashes; DELETE FROM meta;",
      );
      this.setMeta(SOURCE, "sqlite");
      this.setMeta(CONFIRM_LEGACY, "0");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.snap = indexCache(emptyMailCache());
    restrict(this.filePath);
  }

  close(): void {
    this.db.close();
  }

  private diffPeople(cache: MailCache, stats: MailWriteStats) {
    const seen = new Set<string>();
    for (const [email, person] of Object.entries(cache.people)) {
      seen.add(email);
      if (this.snap.people.get(email) === person) continue;
      this.upsertPerson.run(email, JSON.stringify(person));
      stats.written += 1;
    }
    for (const email of this.snap.people.keys()) {
      if (seen.has(email)) continue;
      this.deletePerson.run(email);
      stats.deleted += 1;
    }
  }

  private diffConversations(cache: MailCache, stats: MailWriteStats) {
    const seen = new Set<string>();
    for (const conversation of cache.conversations) {
      seen.add(conversation.id);
      if (this.snap.conversations.get(conversation.id) === conversation) continue;
      this.upsertConversation.run(conversation.id, JSON.stringify(conversation));
      stats.written += 1;
    }
    for (const id of this.snap.conversations.keys()) {
      if (seen.has(id)) continue;
      const messages = this.snap.messages.get(id);
      this.deleteMessagesFor.run(id);
      this.deleteConversation.run(id);
      stats.deleted += 1 + (messages?.size ?? 0);
    }
    const orderKey = cache.conversations.map((conversation) => conversation.id).join("\0");
    if (orderKey !== this.snap.orderKey) {
      this.setMeta("conversationOrder", JSON.stringify(cache.conversations.map((conversation) => conversation.id)));
      stats.written += 1;
    }
  }

  private diffMessages(cache: MailCache, stats: MailWriteStats) {
    const seenConversations = new Set<string>();
    for (const [conversationID, list] of Object.entries(cache.messages)) {
      seenConversations.add(conversationID);
      const prev = this.snap.messages.get(conversationID);
      const seen = new Set<string>();
      list.forEach((message, pos) => {
        seen.add(message.id);
        const prior = prev?.get(message.id);
        if (!prior) {
          this.upsertMessage.run(conversationID, message.id, pos, JSON.stringify(message));
          stats.written += 1;
          return;
        }
        if (prior.ref !== message) {
          this.upsertMessage.run(conversationID, message.id, pos, JSON.stringify(message));
          stats.written += 1;
          return;
        }
        if (prior.pos !== pos) {
          this.updateMessagePos.run(pos, conversationID, message.id);
          stats.written += 1;
        }
      });
      if (!prev) continue;
      for (const id of prev.keys()) {
        if (seen.has(id)) continue;
        this.deleteMessage.run(conversationID, id);
        stats.deleted += 1;
      }
    }
    for (const conversationID of this.snap.messages.keys()) {
      if (seenConversations.has(conversationID)) continue;
      if (this.snap.conversations.has(conversationID) && !cache.conversations.some((c) => c.id === conversationID)) {
        continue;
      }
      const prev = this.snap.messages.get(conversationID);
      this.deleteMessagesFor.run(conversationID);
      stats.deleted += prev?.size ?? 0;
    }
  }

  private diffLabels(cache: MailCache, stats: MailWriteStats) {
    const next = JSON.stringify(cache.gmailLabels);
    if (next === this.snap.labelsJson) return;
    this.setMeta("gmailLabels", next);
    stats.written += 1;
  }

  private diffMeta(cache: MailCache, stats: MailWriteStats) {
    const accountJson = JSON.stringify(cache.account);
    if (accountJson !== this.snap.accountJson) {
      this.setMeta("account", accountJson);
      stats.written += 1;
    }
    if (cache.historyID !== this.snap.historyID) {
      this.setMeta("historyID", cache.historyID);
      stats.written += 1;
    }
    const pageCursorsJson = JSON.stringify(cache.pageCursors);
    if (pageCursorsJson !== this.snap.pageCursorsJson) {
      this.setMeta("pageCursors", pageCursorsJson);
      stats.written += 1;
    }
    const last = cache.lastSyncedAt === null ? "" : String(cache.lastSyncedAt);
    const prev = this.snap.lastSyncedAt === null ? "" : String(this.snap.lastSyncedAt);
    if (last !== prev) {
      this.setMeta("lastSyncedAt", last);
      stats.written += 1;
    }
  }

  private readCache(): MailCache {
    const account = parseJson<Account | null>(this.meta("account") ?? "null", null);
    const historyID = this.meta("historyID") ?? "";
    const lastRaw = this.meta("lastSyncedAt");
    const lastSyncedAt = lastRaw && lastRaw.length > 0 ? Number(lastRaw) : null;
    const pageCursors = parseJson<Record<string, string>>(this.meta("pageCursors") ?? "{}", {});
    const order = parseJson<string[]>(this.meta("conversationOrder") ?? "[]", []);

    const people: MailCache["people"] = {};
    for (const row of this.db.prepare(`SELECT email, json FROM people`).all() as { email: string; json: string }[]) {
      const person = parseJson<Person | null>(row.json, null);
      if (person) people[row.email] = person;
    }

    const byId = new Map<string, Conversation>();
    for (const row of this.db.prepare(`SELECT id, json FROM conversations`).all() as { id: string; json: string }[]) {
      const conversation = parseJson<Conversation | null>(row.json, null);
      if (conversation) byId.set(row.id, conversation);
    }
    const conversations: Conversation[] = [];
    for (const id of order) {
      const conversation = byId.get(id);
      if (!conversation) continue;
      conversations.push(conversation);
      byId.delete(id);
    }
    for (const conversation of byId.values()) conversations.push(conversation);

    const messages: MailCache["messages"] = {};
    for (const row of this.db.prepare(
      `SELECT conversation_id, json FROM messages ORDER BY conversation_id, pos, id`,
    ).all() as { conversation_id: string; json: string }[]) {
      const message = parseJson<Message | null>(row.json, null);
      if (!message) continue;
      const list = messages[row.conversation_id] ?? [];
      list.push(message);
      messages[row.conversation_id] = list;
    }

    const gmailLabels = readCachedLabels(parseJson<unknown>(this.meta("gmailLabels") ?? "[]", []));

    return {
      account,
      people,
      conversations,
      messages,
      gmailLabels,
      historyID,
      pageCursors,
      lastSyncedAt: lastSyncedAt !== null && Number.isFinite(lastSyncedAt) ? lastSyncedAt : null,
    };
  }
}
