import type { InviteStore } from "./inviteStore.js";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";
import { redistributeForks } from "./forks.js";
import { hashedColor, initialsFrom } from "./gmailMap.js";
import { applyDirectoryNames, mergeIncomingPeople } from "./peopleMerge.js";
import { mergeMessages } from "./messageMerge.js";
import { MailDatabase, MailWriteBaseline, normalizeMailCache, type AttachmentHashRow } from "./mailDb.js";
import { MailDbWriterHost } from "./mailDbWriterHost.js";
import { applySentStamps } from "./recentRecipients.js";
import { mailDbPath, mailPath, prefsPath, quotaBackoffPath } from "./paths.js";
import { healContactSignatures } from "./contactSignature.js";
import { withoutReactionUnread } from "./reactionUnread.js";
import { withMessageFace } from "./conversationFace.js";
import { previewLooksLikeReactionNotice } from "./reactionPreview.js";
import { hasShortcutPrefs, readShortcutPrefs, writeShortcutPrefs, type ShortcutPrefs } from "./shortcutPrefs.js";
import { stripUiSettingsSecrets } from "./pluginSecretsCore.js";
import { sanitizeUiSettings } from "./uiSettings.js";
import type { Conversation, MailCache, Message } from "./types.js";

import { parseAppIconStyle, type AppIconStyle } from "./appIconChoice.js";

export type { AppIconStyle };

export type Prefs = {
  appIcon: AppIconStyle;
  /** What was last put on the app bundle's own icon, as "<bundle path>|<app version>|<icon>". See appIcon.ts. */
  appIconWritten: string | null;
  /** Absolute folder for attachment saves. Null uses the system Downloads folder. */
  downloadDir: string | null;
};

export const emptyMail = (): MailCache => ({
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
});

let uiSettingsRev = 0;

export const prefsStore = {
  load(): Prefs {
    try {
      const raw = JSON.parse(fs.readFileSync(prefsPath(), "utf8")) as Partial<Prefs>;
      return {
        appIcon: parseAppIconStyle(raw.appIcon),
        appIconWritten: typeof raw.appIconWritten === "string" ? raw.appIconWritten : null,
        downloadDir: typeof raw.downloadDir === "string" && raw.downloadDir.trim() ? raw.downloadDir : null,
      };
    } catch {
      return { appIcon: "system", appIconWritten: null, downloadDir: null };
    }
  },
  save(patch: Partial<Prefs> & { uiSettings?: Record<string, string> }): void {
    // Only the patch changes. Everything else comes from the file as it is now (not from an earlier read
    // that may have failed), and keys this type does not list, like `shortcuts`, survive.
    let existing: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(prefsPath(), "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>;
    } catch {
      /* first write */
    }
    // The old "dataMode" key (dummy vs real mail) is gone; drop it so prefs.json stops carrying it.
    delete existing.dataMode;
    const next = {
      ...existing,
      appIcon: parseAppIconStyle(existing.appIcon),
      appIconWritten: typeof existing.appIconWritten === "string" ? existing.appIconWritten : null,
      ...patch,
    };
    writeFileAtomic(prefsPath(), JSON.stringify(next, null, 2));
  },
  /** null when the user has never saved a shortcut change here (the renderer may then migrate its own copy up). */
  loadShortcuts(): ShortcutPrefs | null {
    return hasShortcutPrefs(prefsPath()) ? readShortcutPrefs(prefsPath()) : null;
  },
  saveShortcuts(shortcuts: unknown): ShortcutPrefs {
    return writeShortcutPrefs(prefsPath(), shortcuts);
  },
  /** Settings that the window keeps in localStorage. Null-safe: a missing file is an empty map. */
  loadUiSettingsRaw(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(prefsPath(), "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return sanitizeUiSettings((parsed as { uiSettings?: unknown }).uiSettings);
    } catch {
      return {};
    }
  },
  loadUiSettings(): Record<string, string> {
    return stripUiSettingsSecrets(this.loadUiSettingsRaw());
  },
  saveUiSettings(value: unknown, rev = 0): Record<string, string> {
    if (rev < uiSettingsRev) return this.loadUiSettings();
    uiSettingsRev = rev;
    const uiSettings = stripUiSettingsSecrets(sanitizeUiSettings(value));
    this.save({ uiSettings });
    return uiSettings;
  },
};

export type QuotaBackoffState = {
  quietUntil: number;
  strikes: number;
};

export const quotaBackoffStore = {
  load(): QuotaBackoffState {
    try {
      const raw = JSON.parse(fs.readFileSync(quotaBackoffPath(), "utf8")) as Partial<QuotaBackoffState>;
      const quietUntil =
        typeof raw.quietUntil === "number" && Number.isFinite(raw.quietUntil) ? raw.quietUntil : 0;
      const strikes =
        typeof raw.strikes === "number" && Number.isFinite(raw.strikes)
          ? Math.max(0, Math.floor(raw.strikes))
          : 0;
      return { quietUntil, strikes };
    } catch {
      return { quietUntil: 0, strikes: 0 };
    }
  },
  save(state: QuotaBackoffState): void {
    if (state.quietUntil <= Date.now()) {
      this.clear();
      return;
    }
    fs.writeFileSync(
      quotaBackoffPath(),
      JSON.stringify({ quietUntil: state.quietUntil, strikes: state.strikes }),
      { mode: 0o600 },
    );
  },
  clear(): void {
    try {
      fs.unlinkSync(quotaBackoffPath());
    } catch {
      /* already gone */
    }
  },
};

/**
 * Mail persistence. `schedule` remembers the newest cache and, after a short quiet
 * period, writes it to mail.sqlite on a worker thread. Only rows changed since
 * the last dispatched cache cross to the worker (see MailWriteBaseline); a full
 * cache is sent when that baseline is unknown — first write, after clear, after
 * a failed write, or after a load/refresh re-reads disk. Quit and sign-out call
 * `flushSync`. Reads stay on the main-process connection.
 */
const WRITE_DELAY_MS = 1500;
const WRITE_MAX_WAIT_MS = 10_000;

let database: MailDatabase | null = null;
let writer: MailDbWriterHost | null = null;
let writerFailed = false;
let pending: MailCache | undefined;
let dirty = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let firstDirtyAt = 0;
let inflightWrite: Promise<void> = Promise.resolve();
/** Bumped by clear(): a write queued before a clear must never land after it. */
let writeGeneration = 0;
/** What the writer was last told to store; diffs each dispatched cache against it. */
const writeBaseline = new MailWriteBaseline();
let lastCorruptRows = 0;

function databaseOrOpen(): MailDatabase {
  if (!database) database = MailDatabase.open(mailDbPath());
  return database;
}

function writerOrOpen(): MailDbWriterHost | null {
  if (writerFailed) return null;
  if (writer) return writer;
  try {
    databaseOrOpen();
    writer = new MailDbWriterHost(mailDbPath());
    return writer;
  } catch (error) {
    writerFailed = true;
    writeError(error);
    return null;
  }
}

/**
 * Full write on the main connection, for when the writer failed or is gone.
 * The baseline is refreshed from disk first (the writer owned the writes, so
 * this connection's snapshot is stale) and the changeset baseline is dropped
 * until this write lands: after it, disk provably equals `cache`.
 */
function fallbackFullWrite(cache: MailCache): void {
  const db = databaseOrOpen();
  db.refreshBaseline();
  writeBaseline.invalidate();
  db.apply(cache);
  writeBaseline.noteFullWrite(cache);
}

function applyCache(cache: MailCache): Promise<void> {
  const host = writerOrOpen();
  if (!host) {
    fallbackFullWrite(cache);
    return Promise.resolve();
  }
  // prepare() advances the baseline at dispatch; dispatch order is the
  // worker's queue order, so each changeset diffs against the state the
  // previous dispatched write leaves behind.
  const prepared = writeBaseline.prepare(cache);
  const sent =
    prepared.kind === "changeset" ? host.applyChangeset(prepared.changeset) : host.apply(prepared.cache);
  return sent.catch((error) => {
    writerFailed = true;
    writeError(error);
    fallbackFullWrite(cache);
  });
}

/**
 * Write `cache` now: through the writer when it is up (changeset when the
 * baseline is known), otherwise a full write on the main connection. Throws
 * only when the main-connection write also fails.
 */
function writeCacheSync(cache: MailCache): void {
  const host = writerOrOpen();
  if (host) {
    const prepared = writeBaseline.prepare(cache);
    try {
      if (prepared.kind === "changeset") host.applyChangesetSync(prepared.changeset);
      else host.applySync(prepared.cache);
      return;
    } catch (error) {
      // The host kills a timed-out worker, so no queued stale apply
      // can land after the fallback write below.
      writerFailed = true;
      writeError(error);
    }
  }
  fallbackFullWrite(cache);
}

function clearWriteTimer() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
}

function writeError(error: unknown) {
  console.log("[z8l] cache write failed:", error instanceof Error ? error.message : error);
}

let writeFailures = 0;
let writeRetryTimer: ReturnType<typeof setTimeout> | null = null;

function writePending(): Promise<void> {
  if (!dirty || !pending) return inflightWrite;
  const cache = pending;
  const generation = writeGeneration;
  dirty = false;
  inflightWrite = inflightWrite
    .then(() => {
      if (generation !== writeGeneration) return; // cleared while queued
      return applyCache(cache);
    })
    .then(() => {
      writeFailures = 0;
    })
    .catch((error) => {
      if (generation !== writeGeneration) return;
      // Only restore the failed cache when nothing newer was scheduled
      // while it was in flight. Restoring unconditionally clobbered the
      // newer pending cache, and the retry persisted stale state.
      if (!dirty) {
        dirty = true;
        pending = cache;
      }
      writeError(error);
      // Retry with backoff instead of waiting for the next unrelated schedule:
      // a transient SQLite lock should not leave the cache unwritten until quit.
      writeFailures += 1;
      if (!writeRetryTimer) {
        const wait = Math.min(60_000, 2_000 * 2 ** Math.min(writeFailures - 1, 5));
        writeRetryTimer = setTimeout(() => {
          writeRetryTimer = null;
          void writePending();
        }, wait);
        writeRetryTimer.unref?.();
      }
    });
  return inflightWrite;
}

function armWrite() {
  clearWriteTimer();
  const waited = Date.now() - firstDirtyAt;
  const wait = Math.max(0, Math.min(WRITE_DELAY_MS, WRITE_MAX_WAIT_MS - waited));
  writeTimer = setTimeout(() => {
    writeTimer = null;
    void writePending();
  }, wait);
  writeTimer.unref?.();
}

function legacyJsonBackupPath() {
  return `${mailPath()}.pre-sqlite`;
}

function blobBackupPath() {
  return `${mailPath()}.pre-blobs`;
}

function dropStaleTempFiles() {
  try {
    const dir = path.dirname(mailPath());
    const base = path.basename(mailPath());
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.tmp-`)) fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    /* ignore */
  }
}

export const mailStore = {
  /** True when this launch quarantined a corrupt mail.sqlite and is rebuilding from Gmail. */
  recoveredFromCorruption(): boolean {
    return Boolean(database?.recoveredFromCorruption);
  },

  /** Corrupt rows dropped by the last load; >0 means history was invalidated for repair. */
  corruptRowCount(): number {
    return lastCorruptRows;
  },

  load(): MailCache {
    // Disk was just re-read; until the next dispatched write lands, there is
    // no baseline to diff against, so that write is a full apply.
    writeBaseline.invalidate();
    const stored = loadStoredCache();
    lastCorruptRows = databaseOrOpen().takeCorruptRows();
    const stamped = stampMissingFaces(stampEmailedPeople(stored));
    const cache = loadHotThreads(stamped);
    let healed = repairReactionPreviews(repairLoadedReactions(healLoadedCache(cache)));
    if (lastCorruptRows > 0 && healed.historyID) {
      // A corrupt row was dropped but the history cursor survived, so the
      // missing thread would never refetch. Invalidate the cursor: the
      // next sync does a bounded full refill and rewrites the bad row.
      console.log(`[z8l] ${lastCorruptRows} corrupt mail row(s) dropped; history cursor reset for repair`);
      healed = { ...healed, historyID: "" };
    }
    if (healed !== stored) mailStore.schedule(healed);
    return healed;
  },

  /** Queue the newest cache. Changed rows are written after a short quiet period. */
  schedule(cache: MailCache): void {
    pending = cache;
    if (!dirty) firstDirtyAt = Date.now();
    dirty = true;
    armWrite();
  },

  flush(): Promise<void> {
    clearWriteTimer();
    return writePending().then(() => writer?.flush());
  },

  /** Write pending changes now. Used on quit and before sign-out. */
  flushSync(): void {
    clearWriteTimer();
    if (dirty && pending) {
      const cache = pending;
      dirty = false;
      try {
        writeCacheSync(cache);
      } catch (error) {
        if (!dirty) {
          dirty = true;
          pending = cache;
        }
        writeError(error);
      }
      return;
    }
    try {
      writer?.flushSync();
    } catch (error) {
      writeError(error);
    }
  },

  isDirty: () => dirty,

  /** Content hashes of attachments already downloaded. Kept in their own table so a re-sync of message JSON never wipes them. */
  putAttachmentHash(row: AttachmentHashRow): void {
    const host = writerOrOpen();
    if (host) {
      void host.putAttachmentHash(row).catch((error) => {
        console.log("[z8l] attachment hash not saved:", error instanceof Error ? error.message : error);
      });
      return;
    }
    try {
      databaseOrOpen().putAttachmentHash(row);
    } catch (error) {
      console.log("[z8l] attachment hash not saved:", error instanceof Error ? error.message : error);
    }
  },

  attachmentHashes(gmailMessageIDs: string[]): AttachmentHashRow[] {
    try {
      return databaseOrOpen().attachmentHashes(gmailMessageIDs);
    } catch (error) {
      console.log("[z8l] attachment hashes not read:", error instanceof Error ? error.message : error);
      return [];
    }
  },

  loadActionPayloads(bucket: string): unknown[] {
    try {
      return databaseOrOpen().loadActionPayloads(bucket);
    } catch (error) {
      console.log("[z8l] action queue not read:", error instanceof Error ? error.message : error);
      return [];
    }
  },

  replaceActionPayloads(bucket: string, rows: unknown[]): void {
    const host = writerOrOpen();
    if (host) {
      try {
        host.replaceActionPayloadsSync(bucket, rows);
        return;
      } catch (error) {
        writerFailed = true;
        writeError(error);
      }
    }
    databaseOrOpen().replaceActionPayloads(bucket, rows);
  },

  /** Calendar invite tables in mail.sqlite. */
  invites(): InviteStore {
    return databaseOrOpen().invites;
  },

  /** Apple Intelligence summary cache in mail.sqlite. */
  summaries() {
    return databaseOrOpen().summaries;
  },

  readConversation(conversationID: string) {
    return databaseOrOpen().readConversation(conversationID);
  },

  readPeople(emails: string[]) {
    return databaseOrOpen().readPeople(emails);
  },

  readThread(conversationID: string): Message[] {
    return databaseOrOpen().readThread(conversationID);
  },

  statsFacts(timeZone: string) {
    return databaseOrOpen().statsFacts(timeZone);
  },

  contactHistory(email: string) {
    return databaseOrOpen().contactHistory(email);
  },

  usage() {
    return databaseOrOpen().usage();
  },

  /** Cached summaries/hashes for pruned threads (issue #138). Rows stay; artifacts go. */
  pruneThreadArtifacts(conversationIDs: readonly string[], gmailMessageIDs: readonly string[]): void {
    databaseOrOpen().pruneThreadArtifacts(conversationIDs, gmailMessageIDs);
  },

  /** VACUUM mail.sqlite so pruned bytes actually leave the disk. */
  compact(): boolean {
    return databaseOrOpen().compact();
  },

  inboxSnapshot() {
    return databaseOrOpen().inboxSnapshot();
  },

  writeThread(conversationID: string, messages: Message[]): void {
    // The spill writes these rows outside a cache apply; point the baseline
    // at them now (dispatch order is queue order) so the next changeset does
    // not resend the thread. The caller's cache must hold this same list, or
    // no list for the thread, or the next diff would send its older rows back.
    writeBaseline.adoptThread(conversationID, messages);
    const host = writerOrOpen();
    if (host) {
      void host.writeThread(conversationID, messages).catch((error) => {
        console.log("[z8l] message spill failed:", error instanceof Error ? error.message : error);
        try {
          databaseOrOpen().writeThread(conversationID, messages);
        } catch (fallback) {
          // Rows the baseline claims are stored never landed; the next
          // cache write must be a full apply.
          writeBaseline.invalidate();
          console.log("[z8l] message spill failed:", fallback instanceof Error ? fallback.message : fallback);
        }
      });
      return;
    }
    try {
      databaseOrOpen().writeThread(conversationID, messages);
    } catch (error) {
      writeBaseline.invalidate();
      throw error;
    }
  },

  /** Same as `writeThread`, and resolves when the worker (or the fallback) has written. */
  writeThreadAsync(conversationID: string, messages: Message[]): Promise<void> {
    writeBaseline.adoptThread(conversationID, messages);
    const host = writerOrOpen();
    if (host) {
      return host.writeThread(conversationID, messages).catch((error) => {
        writeError(error);
        try {
          databaseOrOpen().writeThread(conversationID, messages);
        } catch (fallback) {
          writeBaseline.invalidate();
          throw fallback;
        }
      });
    }
    try {
      databaseOrOpen().writeThread(conversationID, messages);
    } catch (error) {
      writeBaseline.invalidate();
      throw error;
    }
    return Promise.resolve();
  },

  adoptThread(conversationID: string, messages: Message[]): void {
    // These rows came from disk; only edits on top of them need writing.
    writeBaseline.adoptThread(conversationID, messages);
    databaseOrOpen().adoptThread(conversationID, messages);
  },

  forEachThread(fn: (conversationID: string, messages: Message[]) => void): void {
    databaseOrOpen().forEachThread(fn);
  },

  hotThreadIds(): string[] {
    return databaseOrOpen().hotThreadIds();
  },

  inlineImageThreadIds(): string[] {
    return databaseOrOpen().inlineImageThreadIds();
  },

  /** Immediate write of this cache. Cancels a pending debounced write. */
  save(cache: MailCache): void {
    clearWriteTimer();
    try {
      writeCacheSync(cache);
      dirty = false;
      pending = undefined;
    } catch (error) {
      // Keep the cache pending for retry instead of dropping it.
      dirty = true;
      pending = cache;
      writeError(error);
      throw error;
    }
  },

  clear(): void {
    clearWriteTimer();
    writeGeneration += 1;
    dirty = false;
    pending = undefined;
    // Rows are going away; the next write re-establishes the baseline with
    // a full apply instead of diffing against pre-clear state.
    writeBaseline.invalidate();
    const host = writerOrOpen();
    if (host) {
      try {
        // Clear through the writer: clearing only on the main connection
        // left the writer's diff baseline full of pre-clear rows, so a
        // later apply could skip rewriting rows that no longer exist.
        host.clearSync();
        databaseOrOpen().refreshBaseline();
        fs.rmSync(blobBackupPath(), { force: true });
        return;
      } catch (error) {
        writerFailed = true;
        writeError(error);
      }
    }
    const db = databaseOrOpen();
    db.refreshBaseline();
    db.clear();
    fs.rmSync(blobBackupPath(), { force: true });
  },

  /** Stop the writer and close the read connection. Tests and quit use this. */
  close(): void {
    clearWriteTimer();
    try {
      this.flushSync();
    } catch {
      /* still close */
    }
    writer?.closeSync();
    writer = null;
    writerFailed = false;
    writeBaseline.invalidate();
    try {
      database?.close();
    } catch {
      /* already closed */
    }
    database = null;
  },

  /** Worker thread id while the writer is running. Null when writes fell back to this thread. */
  writerThreadID(): number | null {
    return writer?.threadID ?? null;
  },

  /** Keep the pre-migration cache until the migrated one has loaded cleanly once. */
  backupBeforeBlobMigration(): void {
    try {
      if (!fs.existsSync(blobBackupPath()) && fs.existsSync(mailPath())) {
        fs.copyFileSync(mailPath(), blobBackupPath());
      }
    } catch {
      /* migration still proceeds; the data URLs were only moved, not lost */
    }
  },

  hasBlobBackup: () => fs.existsSync(blobBackupPath()),

  dropBlobBackup(): void {
    fs.rmSync(blobBackupPath(), { force: true });
  },
};

function loadStoredCache(): MailCache {
  dropStaleTempFiles();
  const db = databaseOrOpen();
  if (db.isReady()) {
    db.retireLegacy(mailPath(), legacyJsonBackupPath());
    return db.loadHeads();
  }
  if (db.isEmpty() && fs.existsSync(mailPath())) {
    try {
      const cache = normalizeMailCache(JSON.parse(fs.readFileSync(mailPath(), "utf8")) as unknown);
      db.importCache(cache);
      const backup = legacyJsonBackupPath();
      if (!fs.existsSync(backup)) fs.renameSync(mailPath(), backup);
      else fs.rmSync(mailPath(), { force: true });
      console.log("[z8l] migrated mail.json into mail.sqlite");
      return cache;
    } catch (error) {
      console.log("[z8l] mail.json import failed:", error instanceof Error ? error.message : error);
    }
  }
  db.markReady();
  return db.loadHeads();
}

/** One walk of sent mail, then the To list can sort by who you emailed last. */
function stampEmailedPeople(cache: MailCache): MailCache {
  try {
    const db = databaseOrOpen();
    if (!db.isReady() || db.emailedBackfillDone()) return cache;
    const selfList = [cache.account?.email, ...(cache.account?.selfEmails ?? [])].filter((email): email is string => Boolean(email));
    const self = new Set(selfList.map((email) => email.trim().toLowerCase()).filter(Boolean));
    const applied = applySentStamps(cache.people, db.outgoingRecipientRows([...self]), self);
    const changedKeys = Object.keys(applied.people).filter((key) => applied.people[key] !== cache.people[key]);
    db.finishEmailedBackfill(applied.people, changedKeys);
    if (!applied.changed) return cache;
    console.log("[z8l] ranked people by the last time you emailed them");
    return { ...cache, people: applied.people };
  } catch (error) {
    console.log("[z8l] recent recipients skipped:", error instanceof Error ? error.message : error);
    return cache;
  }
}

/** Fill list-row fields from SQLite once, without keeping the message bodies. */
function stampMissingFaces(cache: MailCache): MailCache {
  if (cache.conversations.every((conversation) => typeof conversation.messageCount === "number")) return cache;
  const updates = new Map<string, Conversation>();
  const byId = new Map(cache.conversations.map((conversation) => [conversation.id, conversation]));
  mailStore.forEachThread((id, messages) => {
    const prev = byId.get(id);
    if (!prev || typeof prev.messageCount === "number") return;
    updates.set(id, withMessageFace(prev, messages));
  });
  const conversations = cache.conversations.map((conversation) => {
    return updates.get(conversation.id) ?? (typeof conversation.messageCount === "number" ? conversation : withMessageFace(conversation, []));
  });
  return { ...cache, conversations };
}

/** Drafts and queued sends stay loaded so compose can edit them without a round trip. */
function loadHotThreads(cache: MailCache): MailCache {
  const ids = mailStore.hotThreadIds();
  if (ids.length === 0) return cache;
  const messages = { ...cache.messages };
  for (const id of ids) {
    if (messages[id]) continue;
    const list = mailStore.readThread(id);
    messages[id] = list;
    mailStore.adoptThread(id, list);
  }
  return { ...cache, messages };
}

/** Replace "reacted via Gmail" previews with the emoji and the message that was reacted to. */
function repairReactionPreviews(cache: MailCache): MailCache {
  const db = databaseOrOpen();
  if (!db.isReady()) return cache;
  let changed = false;
  const conversations = cache.conversations.map((conversation) => {
    if (!previewLooksLikeReactionNotice(conversation.preview ?? "")) return conversation;
    const loaded = cache.messages[conversation.id];
    const list = loaded?.length ? loaded : db.readThread(conversation.id);
    if (!list.length) return conversation;
    const next = withMessageFace(conversation, list);
    if (next === conversation) return conversation;
    changed = true;
    return next;
  });
  return changed ? { ...cache, conversations } : cache;
}

function repairLoadedReactions(cache: MailCache): MailCache {
  const db = databaseOrOpen();
  const messages = { ...cache.messages };
  if (db.isReady()) {
    for (const conversation of cache.conversations) {
      if (!conversation.forwardParentID || messages[conversation.id]?.length) continue;
      const list = db.readThread(conversation.id);
      if (list.length) messages[conversation.id] = list;
    }
  }
  const conversations = withoutReactionUnread(cache.conversations, messages);
  if (conversations.every((conversation, index) => conversation === cache.conversations[index])) return cache;
  return { ...cache, conversations };
}

/**
 * Repair contact details that older builds read from signatures in the quoted history.
 * Runs on every load; it is idempotent, so a healed cache comes back unchanged.
 */
function healLoadedCache(cache: MailCache): MailCache {
  try {
    const healed = healContactSignatures(cache);
    if (!healed.changed) return cache;
    mailStore.schedule(healed.cache);
    console.log("[z8l] re-read contact signatures from each sender's own messages");
    return healed.cache;
  } catch (error) {
    console.log("[z8l] contact signature heal skipped:", error instanceof Error ? error.message : error);
    return cache;
  }
}

export { applyDirectoryNames, mergeMessages };

export function upsertCache(
  cache: MailCache,
  incoming: {
    conversations: Conversation[];
    messages: Record<string, Message[]>;
    people: MailCache["people"][string][];
    historyID?: string;
    pageCursors?: Record<string, string>;
    replaceMessages?: boolean;
    removedIDs?: string[];
  },
): MailCache {
  const removed = new Set(incoming.removedIDs ?? []);
  const conversations = cache.conversations.filter((c) => !removed.has(c.id));
  const convMap = new Map(conversations.map((c) => [c.id, c]));
  for (const next of incoming.conversations) {
    const prev = convMap.get(next.id);
    convMap.set(next.id, {
      ...next,
      localTitle: next.localTitle ?? prev?.localTitle ?? null,
      pinnedAt: next.pinnedAt ?? prev?.pinnedAt ?? null,
      forkParentID: next.forkParentID ?? prev?.forkParentID,
      forkMessageIDs: next.forkMessageIDs ?? prev?.forkMessageIDs,
      forwardParentID: next.forwardParentID ?? prev?.forwardParentID,
      forwardSourceIDs: next.forwardSourceIDs ?? prev?.forwardSourceIDs,
      // A metadata sync has no full body, so it must not drop a pie already computed.
      ...(next.esign || prev?.esign ? { esign: next.esign ?? prev?.esign } : {}),
    });
  }

  const messages = { ...cache.messages };
  for (const id of removed) delete messages[id];
  const selfEmails = [cache.account?.email, ...(cache.account?.selfEmails ?? [])].filter(
    (email): email is string => Boolean(email),
  );
  for (const [id, list] of Object.entries(incoming.messages)) {
    messages[id] = mergeMessages(messages[id], list, incoming.replaceMessages, selfEmails);
  }

  const people = mergeIncomingPeople(cache.people, incoming.people);

  let pageCursors = cache.pageCursors;
  if (incoming.pageCursors) {
    const next = { ...pageCursors };
    for (const key of Object.keys(next)) {
      if (key.startsWith("box:")) delete next[key];
    }
    pageCursors = { ...next, ...incoming.pageCursors };
  }

  const forked = redistributeForks({
    conversations: [...convMap.values()],
    messages,
  });
  forked.conversations = withoutReactionUnread(forked.conversations, forked.messages);

  return {
    ...cache,
    conversations: forked.conversations,
    messages: forked.messages,
    people,
    historyID: incoming.historyID && incoming.historyID.length > 0 ? incoming.historyID : cache.historyID,
    pageCursors,
    // lastSyncedAt is inherited from the cache: ingesting threads (a hydrate,
    // a search page, half a sync) is not a successful sync. SyncWorker
    // advances it only when a whole mail sync completes.
  };
}

export function applyPersonPhotos(
  cache: MailCache,
  photos: { email: string; pictureURL: string }[],
): MailCache {
  if (photos.length === 0) return cache;
  const people = { ...cache.people };
  for (const photo of photos) {
    const key = photo.email.toLowerCase();
    const prev = people[key];
    people[key] = {
      ...prev,
      name: prev?.name || key.split("@")[0] || key,
      email: key,
      initials: prev?.initials || initialsFrom(prev?.name || key),
      color: prev?.color ?? hashedColor(key),
      pictureURL: photo.pictureURL,
    };
  }
  return { ...cache, people };
}

export function setConversationMessagesUnread(
  cache: MailCache,
  conversationID: string,
  unread: boolean,
  selfEmail?: string | null,
): MailCache {
  const list = cache.messages[conversationID];
  if (!list) return cache;
  const self = selfEmail?.trim().toLowerCase() ?? "";
  return {
    ...cache,
    messages: {
      ...cache.messages,
      [conversationID]: list.map((message) => {
        if (!unread || message.isDraft) return { ...message, unread: false };
        if (self && message.from.trim().toLowerCase() === self) return { ...message, unread: false };
        return { ...message, unread: true };
      }),
    },
  };
}

export function patchConversation(
  cache: MailCache,
  id: string,
  patch: Partial<Conversation>,
): MailCache {
  return {
    ...cache,
    conversations: cache.conversations.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  };
}

export function removeConversations(cache: MailCache, ids: string[]): MailCache {
  const drop = new Set(ids);
  const messages = { ...cache.messages };
  for (const id of ids) delete messages[id];
  return {
    ...cache,
    conversations: cache.conversations.filter((c) => !drop.has(c.id)),
    messages,
  };
}
