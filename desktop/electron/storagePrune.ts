import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomic } from "./atomicFile.js";
import type { Conversation, GmailLabel, Message } from "./types.js";

/**
 * Auto-prune oldest cached mail at a local storage threshold (issue #138).
 *
 * Local cache only: nothing here talks to Gmail, and pruned mail re-fetches
 * on open through the existing partial-body hydrate path. The threshold
 * counts the mail cache — mail.sqlite, the search index, inline-image
 * blobs, and the image/avatar caches. Downloaded models are not mail and
 * do not count (they are listed separately in Stats for nerds).
 *
 * A pass evicts oldest-first in the cheapest-to-restore order: full bodies
 * and cached attachment payloads become snippets, AI summaries and
 * attachment hashes for the thread go, its search docs/chunks/vectors go
 * (the indexed_messages row stays as a tombstone so backfill does not
 * re-add it), and blob files no remaining message references are deleted.
 * Thread metadata and message snippets stay, so lists and metadata search
 * keep working; full-text search cannot see a pruned body until the thread
 * is opened again. Starred/important threads are pruned only after every
 * ordinary thread. Drafts, scheduled/queued sends, pinned, To do,
 * snoozed, unread, and waiting-on-a-reply threads are never pruned.
 */

export type StoragePruneSettings = {
  /** Default off: never surprise-prune a user who did not opt in. */
  enabled: boolean;
  /** Cap for the mail cache, in gibibytes as shown in Settings. */
  thresholdGB: number;
};

export const STORAGE_PRUNE_DEFAULTS: StoragePruneSettings = { enabled: false, thresholdGB: 5 };
export const STORAGE_PRUNE_MIN_GB = 0.5;
export const STORAGE_PRUNE_MAX_GB = 100;
/** One background pass touches at most this many threads; the timer repeats while over. */
export const STORAGE_PRUNE_BATCH_THREADS = 200;
export const STORAGE_PRUNE_EVERY_MS = 15 * 60 * 1000;
/** Waiting-on-a-reply window, matching the renderer's Waiting list. */
const WAITING_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export function normalizeStoragePruneSettings(value: unknown): StoragePruneSettings {
  const raw = value && typeof value === "object" ? (value as Partial<StoragePruneSettings>) : {};
  const gb = typeof raw.thresholdGB === "number" && Number.isFinite(raw.thresholdGB)
    ? Math.min(STORAGE_PRUNE_MAX_GB, Math.max(STORAGE_PRUNE_MIN_GB, raw.thresholdGB))
    : STORAGE_PRUNE_DEFAULTS.thresholdGB;
  return { enabled: raw.enabled === true, thresholdGB: Math.round(gb * 10) / 10 };
}

export function thresholdBytes(settings: StoragePruneSettings): number {
  return Math.floor(settings.thresholdGB * 1024 * 1024 * 1024);
}

/** Settings live in prefs.json under `storagePrune`: device-local, never synced. */
export function readStoragePruneSettings(prefsFile: string): StoragePruneSettings {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(prefsFile, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return normalizeStoragePruneSettings((parsed as { storagePrune?: unknown }).storagePrune);
    }
  } catch {
    /* first run */
  }
  return { ...STORAGE_PRUNE_DEFAULTS };
}

export function writeStoragePruneSettings(prefsFile: string, settings: StoragePruneSettings): StoragePruneSettings {
  const next = normalizeStoragePruneSettings(settings);
  let existing: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(prefsFile, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>;
  } catch {
    /* first write */
  }
  writeFileAtomic(prefsFile, JSON.stringify({ ...existing, storagePrune: next }, null, 2));
  return next;
}

export type StoragePruneReport = {
  at: number;
  thresholdBytes: number;
  beforeBytes: number;
  afterBytes: number;
  /** Estimated bytes the evicted bodies/search docs held; afterBytes is the measured truth. */
  prunedBytes: number;
  threads: number;
  /** Newest last-message time among pruned threads: "mail older than …". */
  cutoffAt: number | null;
  /** True when everything prunable is gone and the cache is still over. */
  exhausted: boolean;
};

const REPORT_FILE = "storage-prune.json";

export function readStoragePruneReport(userDataDir: string): StoragePruneReport | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(userDataDir, REPORT_FILE), "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const r = parsed as Partial<StoragePruneReport>;
    if (typeof r.at !== "number" || typeof r.afterBytes !== "number") return null;
    return {
      at: r.at,
      thresholdBytes: typeof r.thresholdBytes === "number" ? r.thresholdBytes : 0,
      beforeBytes: typeof r.beforeBytes === "number" ? r.beforeBytes : 0,
      afterBytes: r.afterBytes,
      prunedBytes: typeof r.prunedBytes === "number" ? r.prunedBytes : 0,
      threads: typeof r.threads === "number" ? r.threads : 0,
      cutoffAt: typeof r.cutoffAt === "number" ? r.cutoffAt : null,
      exhausted: r.exhausted === true,
    };
  } catch {
    return null;
  }
}

export function writeStoragePruneReport(userDataDir: string, report: StoragePruneReport): void {
  try {
    writeFileAtomic(path.join(userDataDir, REPORT_FILE), JSON.stringify(report));
  } catch {
    /* the report is a quiet settings line, never a failure */
  }
}

function dirBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += dirBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    } catch {
      /* vanished mid-walk */
    }
  }
  return total;
}

function fileBytes(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

export type CacheUsage = { totalBytes: number; parts: { label: string; bytes: number }[] };

/** On-disk mail-cache usage: the number the threshold is checked against. */
export function measureCacheUsage(userDataDir: string): CacheUsage {
  const mailFile = path.join(userDataDir, "mail.sqlite");
  const parts = [
    { label: "Mail database", bytes: fileBytes(mailFile) + fileBytes(`${mailFile}-wal`) + fileBytes(`${mailFile}-shm`) },
    { label: "Search index", bytes: dirBytes(path.join(userDataDir, "search")) },
    { label: "Inline image blobs", bytes: dirBytes(path.join(userDataDir, "blobs")) },
    { label: "Image cache", bytes: dirBytes(path.join(userDataDir, "cache")) },
    { label: "Avatars", bytes: dirBytes(path.join(userDataDir, "avatars")) },
  ];
  return { totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0), parts };
}

/** Same file naming as search-worker/db/open.ts indexFileName(). */
export function searchIndexFile(userDataDir: string, accountEmail: string): string {
  const name = `index-${createHash("sha256").update(accountEmail.trim().toLowerCase()).digest("hex").slice(0, 16)}.sqlite`;
  return path.join(userDataDir, "search", name);
}

/**
 * Estimated search-index bytes per Gmail thread (chunk text + vectors +
 * doc rows), read-only. Missing index or schema drift reads as empty:
 * the plan then leans on body bytes and the next pass re-measures.
 */
export function searchBytesByThread(indexFile: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!fs.existsSync(indexFile)) return out;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(indexFile, { readOnly: true });
    db.exec("PRAGMA busy_timeout=2000");
    const rows = db
      .prepare(
        `SELECT c.thread_id AS thread,
                SUM(LENGTH(c.clean_text) + LENGTH(c.embed_header) + LENGTH(c.subject) + LENGTH(c.participants)) AS text_bytes,
                (SELECT COALESCE(SUM(LENGTH(v.vector)), 0) FROM chunk_vectors v
                  JOIN chunks c2 ON c2.id = v.chunk_id WHERE c2.thread_id = c.thread_id) AS vector_bytes
           FROM chunks c GROUP BY c.thread_id`,
      )
      .all() as { thread: string; text_bytes: number | null; vector_bytes: number | null }[];
    for (const row of rows) {
      out.set(row.thread, (row.text_bytes ?? 0) + (row.vector_bytes ?? 0));
    }
  } catch {
    /* no index yet, or a schema this build does not know */
  } finally {
    try {
      db?.close();
    } catch {
      /* already closed */
    }
  }
  return out;
}

/**
 * Delete a thread's search docs (chunks, vectors, and FTS rows cascade)
 * but keep its indexed_messages rows: they are the tombstone that stops
 * backfill from re-adding a pruned thread. Opening the thread re-indexes
 * it through the normal live path. Only called when the indexer process
 * is not running; while it runs, the host posts `prune-threads` instead
 * so the indexer stays the index's only writer.
 */
export function pruneSearchIndexFile(indexFile: string, gmailThreadIds: readonly string[]): number {
  if (gmailThreadIds.length === 0 || !fs.existsSync(indexFile)) return 0;
  const db = new DatabaseSync(indexFile);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON");
    let deleted = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      const del = db.prepare("DELETE FROM docs WHERE gmail_thread_id = ?");
      for (const id of gmailThreadIds) deleted += Number(del.run(id).changes);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (deleted > 0) {
      try {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
      } catch {
        /* a busy checkpoint must not fail the prune; rows are already gone */
      }
    }
    return deleted;
  } finally {
    db.close();
  }
}

/**
 * The search host registers how to prune index docs (post to the indexer,
 * or prune the file directly when it is not running). syncWorker calls
 * requestSearchPrune without importing the Electron-bound host.
 */
type SearchPruner = (accountEmail: string, gmailThreadIds: string[]) => void;
let searchPruner: SearchPruner | null = null;

export function registerSearchPruner(pruner: SearchPruner | null): void {
  searchPruner = pruner;
}

export function requestSearchPrune(accountEmail: string, gmailThreadIds: string[]): void {
  if (gmailThreadIds.length === 0) return;
  try {
    searchPruner?.(accountEmail, gmailThreadIds);
  } catch (error) {
    console.log("[z8l] search prune request failed:", error instanceof Error ? error.message : error);
  }
}

export type PruneCandidate = {
  conversationID: string;
  gmailThreadID: string | null;
  lastMessageAtMs: number;
  /** Estimated reclaimable bytes: heavy bodies + search docs for this thread. */
  bytes: number;
  /** 0 ordinary, 1 starred/important (pruned last). Protected threads never appear. */
  tier: 0 | 1;
};

const PROTECTED_LABEL_NAMES = new Set(["z8l/to do", "z8l/snoozed"]);

/**
 * Why a thread must never be pruned, or null when it may be. Waiting is
 * approximated the way the renderer derives it: my message is newest and
 * inside the 14-day window. Forks/forwards live inside another thread.
 */
export function pruneProtection(
  conversation: Conversation,
  messages: readonly Message[],
  labelsByID: ReadonlyMap<string, GmailLabel>,
  keep: ReadonlySet<string>,
  now: number,
): string | null {
  if (keep.has(conversation.id)) return "open this session";
  if (conversation.forkParentID || conversation.forwardParentID) return "inside another thread";
  if (conversation.mailbox === "drafts" || conversation.hasDraft) return "draft";
  if (conversation.hasScheduled) return "scheduled send";
  if (conversation.pinnedAt) return "pinned";
  if (conversation.unread) return "unread";
  for (const labelID of conversation.userLabelIDs ?? []) {
    const name = labelsByID.get(labelID)?.name.trim().toLowerCase();
    if (name && PROTECTED_LABEL_NAMES.has(name)) return name === "z8l/to do" ? "to do" : "snoozed";
  }
  for (const message of messages) {
    if (message.isDraft) return "draft";
    if (message.scheduledAt || message.scheduleId) return "scheduled send";
    if (message.unread) return "unread";
  }
  const newest = messages[messages.length - 1];
  if (newest?.fromSelf) {
    const sent = Date.parse(newest.sentAt);
    if (Number.isFinite(sent) && now - sent < WAITING_WINDOW_MS) return "waiting on a reply";
  }
  return null;
}

/**
 * Oldest first; within the same day, largest first so the threshold is
 * reached with fewer evictions. Starred/important (tier 1) only after
 * every ordinary thread. Stops once the estimate covers the excess or
 * the batch cap is hit.
 */
export function planPrune(
  candidates: readonly PruneCandidate[],
  excessBytes: number,
  batchLimit = STORAGE_PRUNE_BATCH_THREADS,
): { threads: PruneCandidate[]; estimatedBytes: number } {
  if (excessBytes <= 0 || batchLimit <= 0) return { threads: [], estimatedBytes: 0 };
  const day = (ms: number) => Math.floor(ms / (24 * 60 * 60 * 1000));
  const ordered = [...candidates]
    .filter((candidate) => candidate.bytes > 0)
    .sort((a, b) =>
      a.tier - b.tier ||
      day(a.lastMessageAtMs) - day(b.lastMessageAtMs) ||
      b.bytes - a.bytes ||
      a.lastMessageAtMs - b.lastMessageAtMs,
    );
  const threads: PruneCandidate[] = [];
  let estimatedBytes = 0;
  for (const candidate of ordered) {
    if (threads.length >= batchLimit || estimatedBytes >= excessBytes) break;
    threads.push(candidate);
    estimatedBytes += candidate.bytes;
  }
  return { threads, estimatedBytes };
}

const BLOB_NAME = /z8l-blob:\/\/local\/([a-f0-9]{64}\.(?:png|jpg|gif|webp|bmp))/g;

/** Blob file names a message list still references. */
export function referencedBlobNames(messages: Iterable<readonly Message[]>): Set<string> {
  const names = new Set<string>();
  for (const list of messages) {
    for (const message of list) {
      for (const html of [message.htmlBody, message.rawHtmlBody]) {
        if (!html) continue;
        for (const match of html.matchAll(BLOB_NAME)) names.add(match[1]!);
      }
    }
  }
  return names;
}

/**
 * Delete blob files no remaining message references, oldest first, until
 * `excessBytes` is covered. Referenced blobs are never touched, so a
 * protected thread's inline images survive any pass.
 */
export function pruneUnreferencedBlobs(
  blobsDir: string,
  referenced: ReadonlySet<string>,
  excessBytes: number,
): { files: number; bytes: number } {
  if (excessBytes <= 0) return { files: 0, bytes: 0 };
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(blobsDir, { withFileTypes: true });
  } catch {
    return { files: 0, bytes: 0 };
  }
  const stale: { file: string; bytes: number; mtimeMs: number }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || referenced.has(entry.name)) continue;
    if (!/^[a-f0-9]{64}\.(png|jpg|gif|webp|bmp)$/.test(entry.name)) continue;
    try {
      const stat = fs.statSync(path.join(blobsDir, entry.name));
      stale.push({ file: path.join(blobsDir, entry.name), bytes: stat.size, mtimeMs: stat.mtimeMs });
    } catch {
      /* vanished */
    }
  }
  stale.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let files = 0;
  let bytes = 0;
  for (const item of stale) {
    if (bytes >= excessBytes) break;
    try {
      fs.rmSync(item.file);
      files += 1;
      bytes += item.bytes;
    } catch {
      /* already gone */
    }
  }
  return { files, bytes };
}
