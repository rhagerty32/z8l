import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { INVITE_SCHEMA, InviteStore } from "./inviteStore.js";
import { SUMMARY_SCHEMA, SummaryStore } from "./summaryStore.js";
import { normalizeLabelCounts } from "./labelCounts.js";
import {
  isSqliteCorruption,
  quarantineSqliteFile,
  sqliteCorruptionError,
  sqliteIntegrityOk,
} from "./sqliteRecovery.js";
import { buildContactHistory, type ContactHistory } from "./contactHistory.js";
import { addCountedMessage, createStatsFacts, type StatsFacts } from "./statsFacts.js";
import { normalizeAccountUnread } from "./unreadAccount.js";
import type { SentStamp } from "./recentRecipients.js";
import type { Account, Conversation, GmailLabel, GmailLabelColor, MailCache, Message, Person } from "./types.js";

/**
 * Local mailbox. One SQLite row per person, thread, and message, plus a few meta
 * keys (account, history id, cursors, label list, thread order). A save writes the
 * rows whose objects changed since the last save, inside one transaction.
 *
 * Identity is the in-memory object from the last load or save. Callers that edit a
 * message replace the object (see applyCidDataToMessages) instead of mutating it.
 *
 * The writer-thread path is incremental: the main side diffs the newest cache
 * against a snapshot of the last dispatched cache by reference (diffMailCache)
 * and sends only the changed rows (MailChangeset) to the worker, which applies
 * them in one transaction (applyChangeset). A full-cache apply is the fallback
 * whenever that baseline is unknown: first write, after clear, after a failed
 * write, or after the baseline is refreshed from disk.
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
CREATE TABLE IF NOT EXISTS action_queue (
  bucket TEXT NOT NULL,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (bucket, id)
);
CREATE INDEX IF NOT EXISTS action_queue_bucket_seq ON action_queue(bucket, seq);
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
  pendingJson: string;
  catchUpJson: string;
  pageCursorsJson: string;
  listPrefixesJson: string;
  lastSyncedAt: number | null;
  accountUnread: number | null;
  labelCountsJson: string;
};

/** Reference index of one dispatched cache; the baseline a changeset diffs against. */
export type MailCacheSnapshot = Snap;

/**
 * Only the rows that changed since the baseline snapshot. Plain data, so it
 * structured-clones to the writer thread without carrying the whole mailbox.
 * A deleted conversation also drops its messages, invites, and summaries in
 * the worker, so its message rows are not listed separately. `order` is the
 * full conversation id sequence, present only when it changed. `meta` carries
 * the changed meta keys (account, history id, cursors, labels, ...) already
 * serialized, exactly as a full apply would store them.
 */
export type MailChangeset = {
  people: { email: string; person: Person }[];
  deletePeople: string[];
  conversations: Conversation[];
  deleteConversations: string[];
  order?: string[];
  messages: { conversationID: string; pos: number; message: Message }[];
  /** Position-only moves; the body already on disk is untouched. */
  messagePos: { conversationID: string; id: string; pos: number }[];
  deleteMessages: { conversationID: string; id: string }[];
  /** Whole message threads to drop (orphans with no conversation row). */
  deleteMessageThreads: string[];
  meta: { key: string; value: string }[];
};

/** Rows a changeset carries across the thread boundary (and writes/deletes). */
export function changesetRowCount(changeset: MailChangeset): number {
  return (
    changeset.people.length +
    changeset.deletePeople.length +
    changeset.conversations.length +
    changeset.deleteConversations.length +
    (changeset.order ? 1 : 0) +
    changeset.messages.length +
    changeset.messagePos.length +
    changeset.deleteMessages.length +
    changeset.deleteMessageThreads.length +
    changeset.meta.length
  );
}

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
    listPrefixes: {},
    lastSyncedAt: null,
    accountUnread: null,
    labelCounts: null,
  };
}

function readStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = raw.filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length > 0 ? ids : undefined;
}

function readCatchUpTokens(raw: unknown): { inbox?: string; sent?: string } | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as { inbox?: unknown; sent?: unknown };
  const tokens: { inbox?: string; sent?: string } = {};
  if (typeof value.inbox === "string" && value.inbox) tokens.inbox = value.inbox;
  if (typeof value.sent === "string" && value.sent) tokens.sent = value.sent;
  return tokens.inbox || tokens.sent ? tokens : undefined;
}

function readListPrefixes(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const prefixes: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(raw)) {
    if (!Array.isArray(ids)) continue;
    prefixes[key] = ids.filter((id): id is string => typeof id === "string");
  }
  return prefixes;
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
    pendingThreadIDs: readStringList(value.pendingThreadIDs),
    catchUpTokens: readCatchUpTokens(value.catchUpTokens),
    pageCursors,
    listPrefixes: readListPrefixes(value.listPrefixes),
    lastSyncedAt: typeof value.lastSyncedAt === "number" && Number.isFinite(value.lastSyncedAt) ? value.lastSyncedAt : null,
    accountUnread: normalizeAccountUnread(value.accountUnread),
    labelCounts: normalizeLabelCounts(value.labelCounts),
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
    pendingJson: JSON.stringify(cache.pendingThreadIDs ?? []),
    catchUpJson: JSON.stringify(cache.catchUpTokens ?? {}),
    pageCursorsJson: JSON.stringify(cache.pageCursors),
    listPrefixesJson: JSON.stringify(cache.listPrefixes ?? {}),
    lastSyncedAt: cache.lastSyncedAt,
    accountUnread: normalizeAccountUnread(cache.accountUnread),
    labelCountsJson: JSON.stringify(normalizeLabelCounts(cache.labelCounts)),
  };
}

function sameSnap(prev: unknown, next: unknown, byValue: boolean): boolean {
  if (prev === next) return true;
  if (!byValue || prev === undefined) return false;
  return JSON.stringify(prev) === JSON.stringify(next);
}

/** Index a cache by row identity. Pointer work only; no row is serialized. */
export function snapshotMailCache(cache: MailCache): MailCacheSnapshot {
  return indexCache(cache);
}

/**
 * Point a baseline at rows that reached disk outside a cache apply: a thread
 * spill (writeThread) or a thread adopted from disk (adoptThread). Without
 * this the next changeset would resend the whole thread. The snapshot holds
 * the row references until the next dispatched cache replaces it.
 */
export function adoptThreadInSnapshot(
  snapshot: MailCacheSnapshot,
  conversationID: string,
  messages: Message[],
): void {
  const inner = new Map<string, MsgSnap>();
  messages.forEach((message, pos) => inner.set(message.id, { ref: message, pos }));
  snapshot.messages.set(conversationID, inner);
}

/** Changed meta keys (labels included), serialized as stored. Shared by apply and diff. */
function metaChanges(snap: Snap, cache: MailCache): { key: string; value: string }[] {
  const changes: { key: string; value: string }[] = [];
  const labelsJson = JSON.stringify(cache.gmailLabels);
  if (labelsJson !== snap.labelsJson) changes.push({ key: "gmailLabels", value: labelsJson });
  const accountJson = JSON.stringify(cache.account);
  if (accountJson !== snap.accountJson) changes.push({ key: "account", value: accountJson });
  if (cache.historyID !== snap.historyID) changes.push({ key: "historyID", value: cache.historyID });
  const pendingJson = JSON.stringify(cache.pendingThreadIDs ?? []);
  if (pendingJson !== snap.pendingJson) changes.push({ key: "pendingThreadIDs", value: pendingJson });
  const catchUpJson = JSON.stringify(cache.catchUpTokens ?? {});
  if (catchUpJson !== snap.catchUpJson) changes.push({ key: "catchUpTokens", value: catchUpJson });
  const pageCursorsJson = JSON.stringify(cache.pageCursors);
  if (pageCursorsJson !== snap.pageCursorsJson) changes.push({ key: "pageCursors", value: pageCursorsJson });
  const listPrefixesJson = JSON.stringify(cache.listPrefixes ?? {});
  if (listPrefixesJson !== snap.listPrefixesJson) changes.push({ key: "listPrefixes", value: listPrefixesJson });
  const last = cache.lastSyncedAt === null ? "" : String(cache.lastSyncedAt);
  const prevLast = snap.lastSyncedAt === null ? "" : String(snap.lastSyncedAt);
  if (last !== prevLast) changes.push({ key: "lastSyncedAt", value: last });
  const accountUnread = normalizeAccountUnread(cache.accountUnread);
  if (accountUnread !== snap.accountUnread) {
    changes.push({ key: "accountUnread", value: accountUnread === null ? "" : String(accountUnread) });
  }
  const labelCountsJson = JSON.stringify(normalizeLabelCounts(cache.labelCounts));
  if (labelCountsJson !== snap.labelCountsJson) changes.push({ key: "labelCounts", value: labelCountsJson });
  return changes;
}

/**
 * Rows in `cache` that differ from the baseline snapshot, by object identity.
 * Mirrors the full-apply diff exactly, including the unloaded-thread rule: a
 * thread absent from cache.messages whose conversation is still present was
 * never loaded (or was spilled), so its rows on disk are left alone.
 */
export function diffMailCache(prev: MailCacheSnapshot, cache: MailCache): MailChangeset {
  const changeset: MailChangeset = {
    people: [],
    deletePeople: [],
    conversations: [],
    deleteConversations: [],
    messages: [],
    messagePos: [],
    deleteMessages: [],
    deleteMessageThreads: [],
    meta: metaChanges(prev, cache),
  };

  for (const [email, person] of Object.entries(cache.people)) {
    if (prev.people.get(email) !== person) changeset.people.push({ email, person });
  }
  for (const email of prev.people.keys()) {
    if (!Object.hasOwn(cache.people, email)) changeset.deletePeople.push(email);
  }

  const conversationIDs = new Set<string>();
  for (const conversation of cache.conversations) {
    conversationIDs.add(conversation.id);
    if (prev.conversations.get(conversation.id) !== conversation) changeset.conversations.push(conversation);
  }
  for (const id of prev.conversations.keys()) {
    if (!conversationIDs.has(id)) changeset.deleteConversations.push(id);
  }
  const prevOrder = [...prev.conversations.keys()];
  const orderChanged =
    prevOrder.length !== cache.conversations.length ||
    cache.conversations.some((conversation, index) => conversation.id !== prevOrder[index]);
  if (orderChanged) changeset.order = cache.conversations.map((conversation) => conversation.id);

  const seenThreads = new Set<string>();
  for (const [conversationID, list] of Object.entries(cache.messages)) {
    seenThreads.add(conversationID);
    const prior = prev.messages.get(conversationID);
    const seen = new Set<string>();
    list.forEach((message, pos) => {
      seen.add(message.id);
      const before = prior?.get(message.id);
      if (!before || before.ref !== message) {
        changeset.messages.push({ conversationID, pos, message });
      } else if (before.pos !== pos) {
        changeset.messagePos.push({ conversationID, id: message.id, pos });
      }
    });
    if (!prior) continue;
    for (const id of prior.keys()) {
      if (!seen.has(id)) changeset.deleteMessages.push({ conversationID, id });
    }
  }
  for (const conversationID of prev.messages.keys()) {
    if (seenThreads.has(conversationID)) continue;
    // Messages for this thread were not loaded. Leave the rows on disk.
    if (conversationIDs.has(conversationID)) continue;
    // The conversation deletion drops its messages with it.
    if (prev.conversations.has(conversationID)) continue;
    changeset.deleteMessageThreads.push(conversationID);
  }

  return changeset;
}

export type PreparedMailWrite =
  | { kind: "full"; cache: MailCache }
  | { kind: "changeset"; changeset: MailChangeset };

/**
 * The main side's record of what the writer was last told to store. prepare()
 * diffs against it and advances it at dispatch time, so dispatch order is
 * diff order and the worker's serial queue applies each changeset onto the
 * state the previous one left. If a dispatched write fails, the caller must
 * invalidate(): disk no longer provably matches the baseline, so the next
 * write is a full apply. noteFullWrite() re-baselines after a fallback full
 * write that bypassed prepare().
 */
export class MailWriteBaseline {
  private snap: MailCacheSnapshot | null = null;

  get known(): boolean {
    return this.snap !== null;
  }

  prepare(cache: MailCache): PreparedMailWrite {
    if (!this.snap) {
      this.snap = snapshotMailCache(cache);
      return { kind: "full", cache };
    }
    const changeset = diffMailCache(this.snap, cache);
    this.snap = snapshotMailCache(cache);
    return { kind: "changeset", changeset };
  }

  noteFullWrite(cache: MailCache): void {
    this.snap = snapshotMailCache(cache);
  }

  invalidate(): void {
    this.snap = null;
  }

  /** A spill or disk adopt wrote this thread outside a cache apply. */
  adoptThread(conversationID: string, messages: Message[]): void {
    if (this.snap) adoptThreadInSnapshot(this.snap, conversationID, messages);
  }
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

function jsonEmails(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    const emails = parsed.filter((item): item is string => typeof item === "string");
    return emails.length > 0 ? emails : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Rows whose JSON did not parse (or parsed to the wrong shape) during the
 * most recent reads. A corrupt row used to be skipped silently while the
 * history cursor survived, so the thread never refetched. MailDatabase
 * surfaces the count; mailStore invalidates the cursor so sync refills.
 */
let corruptRowCount = 0;
export function takeCorruptRowCount(): number {
  const n = corruptRowCount;
  corruptRowCount = 0;
  return n;
}
export function noteCorruptRow(): void {
  corruptRowCount += 1;
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    corruptRowCount += 1;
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
  /** Calendar invite tables (calendar_invites, invite_scan, invite_rsvp). */
  readonly invites: InviteStore;
  /** Apple Intelligence summary cache (ai_summaries). */
  readonly summaries: SummaryStore;
  /** Set when open() quarantined a corrupt file and rebuilt empty; the path it was moved to. */
  recoveredFromCorruption: string | null = null;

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
    this.invites = new InviteStore(db);
    this.summaries = new SummaryStore(db);
    this.snap = indexCache(this.readCache(false));
  }

  /**
   * Open the mailbox, rebuilding from Gmail when the file is corrupt. A
   * corrupt mail.sqlite used to throw here and brick the app until the user
   * deleted files by hand; now the file is quarantined with a timestamp
   * (never deleted) and an empty database takes its place, which the sync
   * layer refills because it has no history id. Non-corruption failures
   * (permissions, disk full) still throw — quarantining would not help.
   */
  static open(filePath: string): MailDatabase {
    if (filePath === ":memory:") return MailDatabase.openOnce(filePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    try {
      return MailDatabase.openOnce(filePath);
    } catch (error) {
      if (!isSqliteCorruption(error)) throw error;
      const quarantined = quarantineSqliteFile(filePath);
      console.log(
        `[z8l] mail.sqlite was corrupt (${error instanceof Error ? error.message : error}); ` +
          `moved to ${quarantined} and rebuilding from Gmail`,
      );
      const rebuilt = MailDatabase.openOnce(filePath);
      rebuilt.recoveredFromCorruption = quarantined;
      return rebuilt;
    }
  }

  private static openOnce(filePath: string): MailDatabase {
    const db = new DatabaseSync(filePath);
    try {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
      if (filePath !== ":memory:" && fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
        if (!sqliteIntegrityOk(db)) throw sqliteCorruptionError("integrity_check failed");
      }
      db.exec(SCHEMA);
      db.exec(INVITE_SCHEMA);
      db.exec(SUMMARY_SCHEMA);
      restrict(filePath);
      return new MailDatabase(filePath, db);
    } catch (error) {
      try {
        db.close();
      } catch {
        /* Already closed. */
      }
      throw error;
    }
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
    const cache = this.readCache(true);
    this.snap = indexCache(cache);
    return cache;
  }

  /** Stored threads, messages, and the size of the database files on disk. */
  usage(): { threads: number; messages: number; bytes: number } {
    const threads = this.db.prepare(`SELECT COUNT(*) AS n FROM conversations`).get() as { n: number | bigint };
    const messages = this.db.prepare(`SELECT COUNT(*) AS n FROM messages`).get() as { n: number | bigint };
    let bytes = 0;
    for (const file of [this.filePath, `${this.filePath}-wal`, `${this.filePath}-shm`]) {
      try {
        bytes += fs.statSync(file).size;
      } catch {
        /* The WAL appears only while a write is pending. */
      }
    }
    return { threads: Number(threads.n), messages: Number(messages.n), bytes };
  }

  /** Primary-inbox thread count + unread, for the local inbox-zero snapshot. */
  inboxSnapshot(): { inbox: number; unread: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS inbox,
                COALESCE(SUM(CASE WHEN json_extract(json, '$.unread') IN (1, 'true') THEN 1 ELSE 0 END), 0) AS unread
         FROM conversations
         WHERE json_extract(json, '$.mailbox') = 'inbox'
           AND (json_extract(json, '$.inboxTab') IS NULL OR json_extract(json, '$.inboxTab') = 'primary')`,
      )
      .get() as { inbox: number | bigint; unread: number | bigint };
    return { inbox: Number(row.inbox), unread: Number(row.unread) };
  }

  /** Conversations and people only. Message bodies stay in SQLite until a thread is opened. */
  loadHeads(): MailCache {
    const cache = this.readCache(false);
    this.snap = indexCache(cache);
    return cache;
  }

  /**
   * Re-read the diff baseline from disk. The writer thread owns most
   * writes, so this connection's snapshot goes stale; before a fallback
   * write on this connection (writer failed/timed out) or after a clear
   * through the writer, the baseline must match disk or the diff will
   * skip rows it thinks are already written and keep ghost rows it
   * thinks are already deleted.
   */
  refreshBaseline(): void {
    this.snap = indexCache(this.readCache(true));
  }

  /** Corrupt rows seen since the last call; resets the counter. */
  takeCorruptRows(): number {
    return takeCorruptRowCount();
  }

  /**
   * Header fields for every stored message. Bodies stay in the row; the stats page
   * never needs them, and the window does not keep every thread loaded.
   */
  statsMessages(): Record<
    string,
    {
      from: string;
      sentAt: string;
      recipientEmails?: string[];
      bccEmails?: string[];
      fromSelf?: boolean;
      isDraft?: boolean;
      reaction?: { emoji?: string };
    }[]
  > {
    const rows = this.db
      .prepare(
        `SELECT conversation_id AS conversationID,
                json_extract(json, '$.from') AS sender,
                json_extract(json, '$.sentAt') AS sentAt,
                json_extract(json, '$.recipientEmails') AS recipients,
                json_extract(json, '$.bccEmails') AS bcc,
                json_extract(json, '$.fromSelf') AS fromSelf,
                json_extract(json, '$.isDraft') AS isDraft,
                json_extract(json, '$.reaction.emoji') AS emoji
         FROM messages`,
      )
      .all() as {
      conversationID: string;
      sender: unknown;
      sentAt: unknown;
      recipients: unknown;
      bcc: unknown;
      fromSelf: unknown;
      isDraft: unknown;
      emoji: unknown;
    }[];
    const messages: Record<
      string,
      {
        from: string;
        sentAt: string;
        recipientEmails?: string[];
        bccEmails?: string[];
        fromSelf?: boolean;
        isDraft?: boolean;
        reaction?: { emoji?: string };
      }[]
    > = {};
    for (const row of rows) {
      if (typeof row.sender !== "string" || typeof row.sentAt !== "string") continue;
      const message: {
        from: string;
        sentAt: string;
        recipientEmails?: string[];
        bccEmails?: string[];
        fromSelf?: boolean;
        isDraft?: boolean;
        reaction?: { emoji?: string };
      } = { from: row.sender, sentAt: row.sentAt };
      const recipients = jsonEmails(row.recipients);
      const bcc = jsonEmails(row.bcc);
      if (recipients) message.recipientEmails = recipients;
      if (bcc) message.bccEmails = bcc;
      if (row.fromSelf === 1 || row.fromSelf === true) message.fromSelf = true;
      if (row.isDraft === 1 || row.isDraft === true) message.isDraft = true;
      if (typeof row.emoji === "string" && row.emoji) message.reaction = { emoji: row.emoji };
      const list = messages[row.conversationID] ?? [];
      list.push(message);
      messages[row.conversationID] = list;
    }
    return messages;
  }

  /**
   * Inbox counts for the stats page. One walk, in this process. Hours are the
   * civil hour in `timeZone`, not UTC, so the hour chart matches the Mac clock.
   */
  statsFacts(timeZone: string): StatsFacts {
    const account = parseJson<Account | null>(this.meta("account") ?? "null", null);
    const self = new Set<string>();
    const own = account?.email?.trim().toLowerCase() ?? "";
    if (own) self.add(own);
    for (const email of account?.selfEmails ?? []) {
      const normalized = email.trim().toLowerCase();
      if (normalized) self.add(normalized);
    }
    const facts = createStatsFacts(timeZone, new Date());
    const rows = this.db
      .prepare(
        `SELECT json_extract(m.json, '$.from') AS sender,
                json_extract(m.json, '$.sentAt') AS sentAt,
                json_extract(m.json, '$.recipientEmails') AS recipients,
                json_extract(m.json, '$.bccEmails') AS bcc,
                json_extract(m.json, '$.fromSelf') AS fromSelf,
                json_extract(m.json, '$.isDraft') AS isDraft,
                json_extract(m.json, '$.reaction.emoji') AS emoji
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE json_extract(c.json, '$.mailbox') = 'inbox'
           AND (
             json_extract(c.json, '$.inboxTab') IS NULL
             OR json_extract(c.json, '$.inboxTab') = 'primary'
           )`,
      )
      .all() as {
      sender: unknown;
      sentAt: unknown;
      recipients: unknown;
      bcc: unknown;
      fromSelf: unknown;
      isDraft: unknown;
      emoji: unknown;
    }[];
    for (const row of rows) {
      if (typeof row.sender !== "string" || typeof row.sentAt !== "string") continue;
      const emoji = typeof row.emoji === "string" ? row.emoji : "";
      addCountedMessage(
        facts,
        {
          from: row.sender,
          sentAt: row.sentAt,
          recipientEmails: jsonEmails(row.recipients),
          bccEmails: jsonEmails(row.bcc),
          fromSelf: row.fromSelf === 1 || row.fromSelf === true,
          isDraft: row.isDraft === 1 || row.isDraft === true,
          reactionEmoji: emoji || undefined,
        },
        self,
      );
    }
    return facts;
  }

  readConversation(conversationID: string): Conversation | null {
    const row = this.db
      .prepare(`SELECT json FROM conversations WHERE id = ?`)
      .get(conversationID) as { json: string } | undefined;
    if (!row) return null;
    return parseJson<Conversation | null>(row.json, null);
  }

  readPeople(emails: string[]): Record<string, Person> {
    const people: Record<string, Person> = {};
    const ids = [...new Set(emails.map((email) => email.toLowerCase()))];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const rows = this.db
        .prepare(`SELECT email, json FROM people WHERE lower(email) IN (${chunk.map(() => "?").join(",")})`)
        .all(...chunk) as { email: string; json: string }[];
      for (const row of rows) {
        const person = parseJson<Person | null>(row.json, null);
        if (person) people[row.email.toLowerCase()] = person;
      }
    }
    return people;
  }

  /** Contact page data for one address, folded from the cached threads that involve them. */
  contactHistory(email: string): ContactHistory {
    const target = email.trim().toLowerCase();
    const account = parseJson<Account | null>(this.meta("account") ?? "null", null);
    const selfEmails = [account?.email ?? "", ...(account?.selfEmails ?? [])];
    // Recipient lists are JSON arrays inside the message blob; match the quoted
    // address so a substring of a longer address never counts.
    const like = `%"${target.replace(/[\\%_]/g, (ch) => `\\${ch}`)}"%`;
    const idRows = this.db
      .prepare(
        `SELECT c.id AS id FROM conversations c
         WHERE EXISTS (
           SELECT 1 FROM json_each(json_extract(c.json, '$.participantEmails')) p
           WHERE lower(p.value) = ?
         )
         UNION
         SELECT m.conversation_id AS id FROM messages m
         WHERE lower(json_extract(m.json, '$.from')) = ?
            OR lower(json_extract(m.json, '$.recipientEmails')) LIKE ? ESCAPE '\\'
            OR lower(json_extract(m.json, '$.toEmails')) LIKE ? ESCAPE '\\'
            OR lower(json_extract(m.json, '$.ccEmails')) LIKE ? ESCAPE '\\'`,
      )
      .all(target, target, like, like, like) as { id: string }[];
    const conversations: Conversation[] = [];
    const messagesByConversation: Record<string, Message[]> = {};
    const conversationRow = this.db.prepare(`SELECT json FROM conversations WHERE id = ?`);
    for (const { id } of idRows) {
      const row = conversationRow.get(id) as { json: string } | undefined;
      const conversation = row ? parseJson<Conversation | null>(row.json, null) : null;
      if (!conversation) continue;
      conversations.push(conversation);
      messagesByConversation[id] = this.readThread(id);
    }
    return buildContactHistory({ email: target, selfEmails, conversations, messagesByConversation });
  }

  readThread(conversationID: string): Message[] {
    const rows = this.db
      .prepare(`SELECT json FROM messages WHERE conversation_id = ? ORDER BY pos, id`)
      .all(conversationID) as { json: string }[];
    const messages: Message[] = [];
    for (const row of rows) {
      const message = parseJson<Message | null>(row.json, null);
      if (message && typeof message === "object" && typeof message.id === "string") messages.push(message);
      else if (message !== null) noteCorruptRow();
    }
    return messages;
  }

  /** Write one thread's messages now and drop them from the diff baseline so they are not held in memory. */
  writeThread(conversationID: string, messages: Message[]): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare(`SELECT id FROM messages WHERE conversation_id = ?`)
        .all(conversationID) as { id: string }[];
      const seen = new Set<string>();
      messages.forEach((message, pos) => {
        seen.add(message.id);
        this.upsertMessage.run(conversationID, message.id, pos, JSON.stringify(message));
      });
      for (const row of existing) {
        if (!seen.has(row.id)) this.deleteMessage.run(conversationID, row.id);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.snap.messages.delete(conversationID);
  }

  /** The in-memory list is the baseline, so a later edit diffs against it instead of rewriting every row. */
  adoptThread(conversationID: string, messages: Message[]): void {
    const inner = new Map<string, MsgSnap>();
    messages.forEach((message, pos) => inner.set(message.id, { ref: message, pos }));
    this.snap.messages.set(conversationID, inner);
  }

  threadIds(): string[] {
    return (this.db.prepare(`SELECT id FROM conversations`).all() as { id: string }[]).map((row) => row.id);
  }

  hotThreadIds(): string[] {
    return (
      this.db
        .prepare(
          `SELECT DISTINCT conversation_id AS id FROM messages
           WHERE json_extract(json, '$.isDraft') = 1
              OR IFNULL(json_extract(json, '$.scheduledAt'), '') != ''
              OR IFNULL(json_extract(json, '$.scheduleId'), '') != ''`,
        )
        .all() as { id: string }[]
    ).map((row) => row.id);
  }

  inlineImageThreadIds(): string[] {
    return (
      this.db
        .prepare(`SELECT DISTINCT conversation_id AS id FROM messages WHERE instr(json, 'data:image') > 0`)
        .all() as { id: string }[]
    ).map((row) => row.id);
  }

  forEachThread(fn: (conversationID: string, messages: Message[]) => void): void {
    const rows = this.db
      .prepare(`SELECT conversation_id, json FROM messages ORDER BY conversation_id, pos, id`)
      .all() as { conversation_id: string; json: string }[];
    let current = "";
    let list: Message[] = [];
    const flush = () => {
      if (current) fn(current, list);
    };
    for (const row of rows) {
      if (row.conversation_id !== current) {
        flush();
        current = row.conversation_id;
        list = [];
      }
      const message = parseJson<Message | null>(row.json, null);
      if (message && typeof message === "object" && typeof message.id === "string") list.push(message);
      else if (message !== null) noteCorruptRow();
    }
    flush();
  }

  apply(cache: MailCache, options?: { byValue?: boolean }): MailWriteStats {
    const stats: MailWriteStats = { written: 0, deleted: 0 };
    const byValue = options?.byValue === true;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.diffPeople(cache, stats, byValue);
      this.diffConversations(cache, stats, byValue);
      this.diffMessages(cache, stats, byValue);
      for (const { key, value } of metaChanges(this.snap, cache)) {
        this.setMeta(key, value);
        stats.written += 1;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.snap = indexCache(cache);
    restrict(this.filePath);
    return stats;
  }

  /**
   * Apply one incremental changeset in a single transaction. The diff
   * baseline is maintained row by row, so a later full apply (the fallback
   * after a clear or failure) still diffs against what is actually on disk
   * instead of a stale pre-changeset snapshot.
   */
  applyChangeset(changeset: MailChangeset): MailWriteStats {
    const stats: MailWriteStats = { written: 0, deleted: 0 };
    if (changesetRowCount(changeset) === 0) return stats;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const { email, person } of changeset.people) {
        this.upsertPerson.run(email, JSON.stringify(person));
        stats.written += 1;
      }
      for (const email of changeset.deletePeople) {
        this.deletePerson.run(email);
        stats.deleted += 1;
      }
      for (const conversation of changeset.conversations) {
        this.upsertConversation.run(conversation.id, JSON.stringify(conversation));
        stats.written += 1;
      }
      for (const { conversationID, pos, message } of changeset.messages) {
        this.upsertMessage.run(conversationID, message.id, pos, JSON.stringify(message));
        stats.written += 1;
      }
      for (const { conversationID, id, pos } of changeset.messagePos) {
        this.updateMessagePos.run(pos, conversationID, id);
        stats.written += 1;
      }
      for (const { conversationID, id } of changeset.deleteMessages) {
        this.deleteMessage.run(conversationID, id);
        stats.deleted += 1;
      }
      for (const conversationID of changeset.deleteMessageThreads) {
        stats.deleted += this.messageCount(conversationID);
        this.deleteMessagesFor.run(conversationID);
      }
      // Conversation deletions last, so they also drop any message rows the
      // same changeset touched for a thread that no longer exists.
      for (const id of changeset.deleteConversations) {
        stats.deleted += 1 + this.messageCount(id);
        this.deleteMessagesFor.run(id);
        this.deleteConversation.run(id);
        this.invites.dropConversation(id);
        this.summaries.dropConversation(id);
      }
      if (changeset.order) {
        this.setMeta("conversationOrder", JSON.stringify(changeset.order));
        stats.written += 1;
      }
      for (const { key, value } of changeset.meta) {
        this.setMeta(key, value);
        stats.written += 1;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.adoptChangeset(changeset);
    restrict(this.filePath);
    return stats;
  }

  private messageCount(conversationID: string): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?`)
      .get(conversationID) as { n: number | bigint };
    return Number(row.n);
  }

  /** Fold an applied changeset into the diff baseline. */
  private adoptChangeset(changeset: MailChangeset): void {
    for (const { email, person } of changeset.people) this.snap.people.set(email, person);
    for (const email of changeset.deletePeople) this.snap.people.delete(email);
    for (const conversation of changeset.conversations) this.snap.conversations.set(conversation.id, conversation);
    for (const { conversationID, pos, message } of changeset.messages) {
      let inner = this.snap.messages.get(conversationID);
      if (!inner) {
        inner = new Map<string, MsgSnap>();
        this.snap.messages.set(conversationID, inner);
      }
      inner.set(message.id, { ref: message, pos });
    }
    for (const { conversationID, id, pos } of changeset.messagePos) {
      const prior = this.snap.messages.get(conversationID)?.get(id);
      if (prior) prior.pos = pos;
    }
    for (const { conversationID, id } of changeset.deleteMessages) {
      this.snap.messages.get(conversationID)?.delete(id);
    }
    for (const conversationID of changeset.deleteMessageThreads) this.snap.messages.delete(conversationID);
    for (const id of changeset.deleteConversations) {
      this.snap.conversations.delete(id);
      this.snap.messages.delete(id);
    }
    if (changeset.order) {
      // Rebuild in stored order; a full apply compares order by sequence.
      const ordered = new Map<string, Conversation>();
      for (const id of changeset.order) {
        const conversation = this.snap.conversations.get(id);
        if (conversation) ordered.set(id, conversation);
      }
      for (const [id, conversation] of this.snap.conversations) {
        if (!ordered.has(id)) ordered.set(id, conversation);
      }
      this.snap.conversations = ordered;
      this.snap.orderKey = changeset.order.join("\0");
    }
    for (const { key, value } of changeset.meta) {
      if (key === "gmailLabels") this.snap.labelsJson = value;
      else if (key === "account") this.snap.accountJson = value;
      else if (key === "historyID") this.snap.historyID = value;
      else if (key === "pendingThreadIDs") this.snap.pendingJson = value;
      else if (key === "catchUpTokens") this.snap.catchUpJson = value;
      else if (key === "pageCursors") this.snap.pageCursorsJson = value;
      else if (key === "listPrefixes") this.snap.listPrefixesJson = value;
      else if (key === "lastSyncedAt") this.snap.lastSyncedAt = value === "" ? null : Number(value);
      else if (key === "accountUnread") this.snap.accountUnread = value === "" ? null : Number(value);
      else if (key === "labelCounts") this.snap.labelCountsJson = value;
    }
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

  /** True after the one-time walk that records who you have emailed. */
  emailedBackfillDone(): boolean {
    return this.meta("emailedAt") === "1";
  }

  /**
   * Headers of mail you sent. Drafts stay out. The caller passes your own addresses
   * so a send from the main account counts even when `fromSelf` was not stored.
   */
  outgoingRecipientRows(selfEmails: readonly string[]): SentStamp[] {
    const self = [...new Set(selfEmails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
    const fromMatch = self.length > 0 ? `OR lower(json_extract(json, '$.from')) IN (${self.map(() => "?").join(", ")})` : "";
    const rows = this.db
      .prepare(
        `SELECT json_extract(json, '$.from') AS sender,
                json_extract(json, '$.sentAt') AS sentAt,
                json_extract(json, '$.fromSelf') AS fromSelf,
                json_extract(json, '$.recipientEmails') AS recipients
         FROM messages
         WHERE json_extract(json, '$.isDraft') IS NOT 1
           AND (
             json_extract(json, '$.fromSelf') = 1
             ${fromMatch}
           )`,
      )
      .all(...self) as {
      sender: unknown;
      sentAt: unknown;
      fromSelf: unknown;
      recipients: unknown;
    }[];
    const stamps: SentStamp[] = [];
    for (const row of rows) {
      if (typeof row.sender !== "string" || typeof row.sentAt !== "string") continue;
      const stamp: SentStamp = { from: row.sender, sentAt: row.sentAt };
      if (row.fromSelf === 1 || row.fromSelf === true) stamp.fromSelf = true;
      const recipients = jsonEmails(row.recipients);
      if (recipients) stamp.recipientEmails = recipients;
      stamps.push(stamp);
    }
    return stamps;
  }

  /** Write the stamped people and remember that the walk finished. One transaction. */
  finishEmailedBackfill(people: Record<string, Person>, changedKeys: readonly string[]): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const key of changedKeys) {
        const person = people[key];
        if (!person) continue;
        this.upsertPerson.run(key, JSON.stringify(person));
      }
      this.setMeta("emailedAt", "1");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    for (const key of changedKeys) {
      const person = people[key];
      if (person) this.snap.people.set(key, person);
    }
  }

  /**
   * Drop cached artifacts for pruned threads (issue #138): AI summaries and
   * attachment hashes. Message and conversation rows stay — lists and
   * metadata search keep working, and opening a thread re-fetches its body.
   * One transaction, so a kill mid-prune leaves a consistent database.
   */
  pruneThreadArtifacts(conversationIDs: readonly string[], gmailMessageIDs: readonly string[]): void {
    if (conversationIDs.length === 0 && gmailMessageIDs.length === 0) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const summaries = this.db.prepare("DELETE FROM ai_summaries WHERE conversation_id = ?");
      for (const id of conversationIDs) summaries.run(id);
      const hashes = this.db.prepare("DELETE FROM attachment_hashes WHERE gmail_message_id = ?");
      for (const id of gmailMessageIDs) hashes.run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Reclaim freed pages after a prune: deleting rows alone does not shrink
   * the file, so the storage threshold is only met once VACUUM runs.
   * Best-effort — a busy database keeps its rows deleted and the next
   * pass retries the vacuum.
   */
  compact(): boolean {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
      restrict(this.filePath);
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        "DELETE FROM messages; DELETE FROM conversations; DELETE FROM people; DELETE FROM attachment_hashes; DELETE FROM meta; DELETE FROM calendar_invites; DELETE FROM invite_scan; DELETE FROM invite_rsvp; DELETE FROM ai_summaries; DELETE FROM action_queue;",
      );
      this.setMeta(SOURCE, "sqlite");
      this.setMeta(CONFIRM_LEGACY, "0");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.snap = indexCache(emptyMailCache());
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
    } catch {
      /* a busy checkpoint must not fail sign-out; rows are already deleted */
    }
    restrict(this.filePath);
  }

  loadActionPayloads(bucket: string): unknown[] {
    const rows = this.db
      .prepare(`SELECT json FROM action_queue WHERE bucket = ? ORDER BY seq ASC, id ASC`)
      .all(bucket) as { json: string }[];
    const out: unknown[] = [];
    for (const row of rows) {
      try {
        out.push(JSON.parse(row.json) as unknown);
      } catch {
        noteCorruptRow();
      }
    }
    return out;
  }

  /**
   * Action-queue rows are the send/label/mutation outboxes: the durable
   * record a queued send, its `sending` marker, and an unsend all rely on.
   * The mailbox cache runs WAL + synchronous=NORMAL (a lost tail re-syncs
   * from Gmail), but NORMAL only fsyncs at checkpoint, so a power loss
   * could drop the last committed outbox transition — a lost enqueue loses
   * mail the composer already cleared, a lost `sending` marker resends as
   * a duplicate, a lost cancel resurrects an undone send. These writes are
   * rare (a few per send), so pay FULL here and only here: fsync the WAL
   * on commit, then restore NORMAL for cache traffic.
   */
  replaceActionPayloads(bucket: string, rows: readonly unknown[]): void {
    this.db.exec("PRAGMA synchronous = FULL");
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.prepare(`DELETE FROM action_queue WHERE bucket = ?`).run(bucket);
        const insert = this.db.prepare(`INSERT INTO action_queue (bucket, id, seq, json) VALUES (?, ?, ?, ?)`);
        rows.forEach((row, index) => {
          const id =
            row && typeof row === "object" && "id" in row && typeof (row as { id: unknown }).id === "string"
              ? (row as { id: string }).id
              : row && typeof row === "object" && "threadID" in row && "kind" in row
                ? `${String((row as { threadID: unknown }).threadID)}:${String((row as { kind: unknown }).kind)}`
                : `${bucket}-${index}`;
          insert.run(bucket, id, index, JSON.stringify(row));
        });
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } finally {
      this.db.exec("PRAGMA synchronous = NORMAL");
    }
  }

  loadActionRows(): import("./actionQueue.js").ActionQueueRow[] {
    return this.loadActionPayloads("mutation") as import("./actionQueue.js").ActionQueueRow[];
  }

  saveActionRows(rows: readonly import("./actionQueue.js").ActionQueueRow[]): void {
    this.replaceActionPayloads("mutation", rows);
  }

  close(): void {
    this.db.close();
  }

  private diffPeople(cache: MailCache, stats: MailWriteStats, byValue: boolean) {
    const seen = new Set<string>();
    for (const [email, person] of Object.entries(cache.people)) {
      seen.add(email);
      if (sameSnap(this.snap.people.get(email), person, byValue)) continue;
      this.upsertPerson.run(email, JSON.stringify(person));
      stats.written += 1;
    }
    for (const email of this.snap.people.keys()) {
      if (seen.has(email)) continue;
      this.deletePerson.run(email);
      stats.deleted += 1;
    }
  }

  private diffConversations(cache: MailCache, stats: MailWriteStats, byValue: boolean) {
    const seen = new Set<string>();
    for (const conversation of cache.conversations) {
      seen.add(conversation.id);
      if (sameSnap(this.snap.conversations.get(conversation.id), conversation, byValue)) continue;
      this.upsertConversation.run(conversation.id, JSON.stringify(conversation));
      stats.written += 1;
    }
    for (const id of this.snap.conversations.keys()) {
      if (seen.has(id)) continue;
      const messages = this.snap.messages.get(id);
      this.deleteMessagesFor.run(id);
      this.deleteConversation.run(id);
      this.invites.dropConversation(id);
      this.summaries.dropConversation(id);
      stats.deleted += 1 + (messages?.size ?? 0);
    }
    const orderKey = cache.conversations.map((conversation) => conversation.id).join("\0");
    if (orderKey !== this.snap.orderKey) {
      this.setMeta("conversationOrder", JSON.stringify(cache.conversations.map((conversation) => conversation.id)));
      stats.written += 1;
    }
  }

  private diffMessages(cache: MailCache, stats: MailWriteStats, byValue: boolean) {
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
        if (!sameSnap(prior.ref, message, byValue)) {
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
      // Messages for this thread were not loaded. Leave the rows on disk.
      if (cache.conversations.some((c) => c.id === conversationID)) continue;
      if (this.snap.conversations.has(conversationID)) continue;
      const prev = this.snap.messages.get(conversationID);
      this.deleteMessagesFor.run(conversationID);
      stats.deleted += prev?.size ?? 0;
    }
  }

  private readCache(includeMessages: boolean): MailCache {
    const account = parseJson<Account | null>(this.meta("account") ?? "null", null);
    const historyID = this.meta("historyID") ?? "";
    const lastRaw = this.meta("lastSyncedAt");
    const lastSyncedAt = lastRaw && lastRaw.length > 0 ? Number(lastRaw) : null;
    const pageCursors = parseJson<Record<string, string>>(this.meta("pageCursors") ?? "{}", {});
    const listPrefixes = readListPrefixes(parseJson<unknown>(this.meta("listPrefixes") ?? "{}", {}));
    const order = parseJson<string[]>(this.meta("conversationOrder") ?? "[]", []);

    const people: MailCache["people"] = {};
    for (const row of this.db.prepare(`SELECT email, json FROM people`).all() as { email: string; json: string }[]) {
      const person = parseJson<Person | null>(row.json, null);
      if (person && typeof person === "object" && typeof person.email === "string") people[row.email] = person;
      else if (person !== null) noteCorruptRow();
    }

    const byId = new Map<string, Conversation>();
    for (const row of this.db.prepare(`SELECT id, json FROM conversations`).all() as { id: string; json: string }[]) {
      const conversation = parseJson<Conversation | null>(row.json, null);
      if (conversation && typeof conversation === "object" && conversation.id === row.id) byId.set(row.id, conversation);
      else if (conversation !== null) noteCorruptRow();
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
    if (includeMessages) {
      for (const row of this.db.prepare(
        `SELECT conversation_id, json FROM messages ORDER BY conversation_id, pos, id`,
      ).all() as { conversation_id: string; json: string }[]) {
        const message = parseJson<Message | null>(row.json, null);
        if (!message || typeof message !== "object" || typeof message.id !== "string") {
          if (message !== null) noteCorruptRow();
          continue;
        }
        const list = messages[row.conversation_id] ?? [];
        list.push(message);
        messages[row.conversation_id] = list;
      }
    }

    const gmailLabels = readCachedLabels(parseJson<unknown>(this.meta("gmailLabels") ?? "[]", []));

    return {
      account,
      people,
      conversations,
      messages,
      gmailLabels,
      historyID,
      pendingThreadIDs: readStringList(parseJson<unknown>(this.meta("pendingThreadIDs") ?? "[]", [])),
      catchUpTokens: readCatchUpTokens(parseJson<unknown>(this.meta("catchUpTokens") ?? "{}", {})),
      pageCursors,
      listPrefixes,
      lastSyncedAt: lastSyncedAt !== null && Number.isFinite(lastSyncedAt) ? lastSyncedAt : null,
      accountUnread: normalizeAccountUnread(this.meta("accountUnread") ? Number(this.meta("accountUnread")) : null),
      labelCounts: normalizeLabelCounts(parseJson<unknown>(this.meta("labelCounts") ?? "null", null)),
    };
  }
}
