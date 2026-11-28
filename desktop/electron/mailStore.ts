import fs from "node:fs";
import path from "node:path";
import { createCacheWriter } from "./cacheWriter.js";
import { redistributeForks } from "./forks.js";
import { hashedColor, initialsFrom } from "./gmailMap.js";
import { mailPath, prefsPath, quotaBackoffPath } from "./paths.js";
import { hasShortcutPrefs, readShortcutPrefs, writeShortcutPrefs, type ShortcutPrefs } from "./shortcutPrefs.js";
import type { Conversation, DataMode, GmailLabel, GmailLabelColor, MailCache, Message, Person } from "./types.js";

export type AppIconStyle = "light" | "dark" | "clear";

export type Prefs = {
  dataMode: DataMode;
  appIcon: AppIconStyle;
  /** Gmail push (Settings, Accounts). Names are not secrets. Absent until the user fills the form. */
  gmailPush?: { topic: string; subscription: string; enabled: boolean };
};

function parseGmailPush(value: unknown): Prefs["gmailPush"] {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.topic !== "string" || typeof raw.subscription !== "string") return undefined;
  return { topic: raw.topic, subscription: raw.subscription, enabled: raw.enabled === true };
}

function parseAppIcon(value: unknown): AppIconStyle {
  return value === "dark" || value === "clear" ? value : "light";
}

export const emptyMail = (): MailCache => ({
  account: null,
  people: {},
  conversations: [],
  messages: {},
  gmailLabels: [],
  historyID: "",
  pageCursors: {},
  lastSyncedAt: null,
});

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

export const prefsStore = {
  load(): Prefs {
    try {
      const raw = JSON.parse(fs.readFileSync(prefsPath(), "utf8")) as Partial<Prefs>;
      return {
        dataMode: raw.dataMode === "real" ? "real" : "dummy",
        appIcon: parseAppIcon(raw.appIcon),
        ...(parseGmailPush(raw.gmailPush) ? { gmailPush: parseGmailPush(raw.gmailPush) } : {}),
      };
    } catch {
      return { dataMode: "dummy", appIcon: "light" };
    }
  },
  save(patch: Partial<Prefs>): void {
    const next: Prefs = { ...this.load(), ...patch };
    // Merge over the file so keys this type does not list, like `shortcuts`, survive.
    let existing: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(prefsPath(), "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>;
    } catch {
      /* first write */
    }
    fs.writeFileSync(prefsPath(), JSON.stringify({ ...existing, ...next }, null, 2), { mode: 0o600 });
  },
  /** null when the user has never saved a shortcut change here (the renderer may then migrate its own copy up). */
  loadShortcuts(): ShortcutPrefs | null {
    return hasShortcutPrefs(prefsPath()) ? readShortcutPrefs(prefsPath()) : null;
  },
  saveShortcuts(shortcuts: unknown): ShortcutPrefs {
    return writeShortcutPrefs(prefsPath(), shortcuts);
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
 * Cache persistence. Writes are debounced and atomic (see cacheWriter.ts): callers
 * `schedule` the newest cache and the file is written once per burst, off the poll
 * path. Quit and sign-out call `flushSync`.
 *
 * Note for later: the next step is SQLite (one row per thread, written from a
 * utility process) so a one-thread change costs one row instead of a full
 * `JSON.stringify` of the mailbox. Not done here; `schedule/flush/flushSync` is the
 * seam that would change.
 */
const writer = createCacheWriter<MailCache>({
  path: () => mailPath(),
  serialize: (cache) => JSON.stringify(cache),
  onError: (error) => console.log("[z8l] cache write failed:", error instanceof Error ? error.message : error),
});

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

function blobBackupPath() {
  return `${mailPath()}.pre-blobs`;
}

export const mailStore = {
  load(): MailCache {
    dropStaleTempFiles();
    try {
      const raw = JSON.parse(fs.readFileSync(mailPath(), "utf8")) as MailCache;
      return {
        account: raw.account ?? null,
        people: raw.people ?? {},
        conversations: raw.conversations ?? [],
        messages: raw.messages ?? {},
        gmailLabels: readCachedLabels(raw.gmailLabels),
        historyID: raw.historyID ?? "",
        pageCursors: raw.pageCursors ?? {},
        lastSyncedAt: raw.lastSyncedAt ?? null,
      };
    } catch {
      return emptyMail();
    }
  },

  /** Queue the newest cache for a debounced atomic write. */
  schedule(cache: MailCache): void {
    writer.schedule(cache);
  },

  flush(): Promise<void> {
    return writer.flush();
  },

  /** Write pending changes now. Used on quit and before sign-out. */
  flushSync(): void {
    writer.flushSync();
  },

  isDirty: () => writer.isDirty(),
  writerStats: () => writer.stats(),

  /** Immediate atomic write. */
  save(cache: MailCache): void {
    writer.cancel();
    const target = mailPath();
    const tmp = `${target}.tmp-direct`;
    fs.writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
    fs.renameSync(tmp, target);
  },

  clear(): void {
    this.save(emptyMail());
    fs.rmSync(blobBackupPath(), { force: true });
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

export function mergeMessages(
  existing: Message[] | undefined,
  incoming: Message[],
): Message[] {
  if (!incoming.length) return existing ?? [];
  if (!existing?.length) return incoming;
  const incomingPartial = incoming.every((m) => m.isPartial);
  const existingFull = existing.some((m) => !m.isPartial);
  if (incomingPartial && existingFull) return existing;
  return incoming;
}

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
    });
  }

  const messages = { ...cache.messages };
  for (const id of removed) delete messages[id];
  for (const [id, list] of Object.entries(incoming.messages)) {
    messages[id] = incoming.replaceMessages ? list : mergeMessages(messages[id], list);
  }

  const people = { ...cache.people };
  for (const person of incoming.people) {
    const prev = people[person.email];
    if (!prev) {
      people[person.email] = person;
      continue;
    }
    const locked = Boolean(prev.nameLocked);
    people[person.email] = {
      ...prev,
      ...person,
      name: locked ? prev.name : richerName(prev.name, person.name, person.email),
      initials: locked ? prev.initials : person.initials || prev.initials,
      nameLocked: locked || Boolean(person.nameLocked),
      title: person.title || prev.title,
      company: person.company || prev.company,
      phone: person.phone || prev.phone,
      website: person.website || prev.website,
      address: person.address || prev.address,
      signatureText: person.signatureText || prev.signatureText,
      pictureURL: person.pictureURL || prev.pictureURL,
    };
  }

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

  return {
    ...cache,
    conversations: forked.conversations,
    messages: forked.messages,
    people,
    historyID: incoming.historyID && incoming.historyID.length > 0 ? incoming.historyID : cache.historyID,
    pageCursors,
    lastSyncedAt: Date.now(),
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
      name: prev?.name || key.split("@")[0] || key,
      email: key,
      initials: prev?.initials || initialsFrom(prev?.name || key),
      color: prev?.color ?? hashedColor(key),
      title: prev?.title,
      company: prev?.company,
      phone: prev?.phone,
      website: prev?.website,
      address: prev?.address,
      nameLocked: prev?.nameLocked,
      pictureURL: photo.pictureURL,
    };
  }
  return { ...cache, people };
}

export function applyDirectoryNames(cache: MailCache, names: Record<string, string>): MailCache {
  const entries = Object.entries(names);
  if (entries.length === 0) return cache;
  const people = { ...cache.people };
  let changed = false;
  for (const [email, name] of entries) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = email.toLowerCase();
    const prev = people[key];
    if (prev?.nameLocked) continue;
    const nextName = prev ? richerName(prev.name, trimmed, key) : trimmed;
    const person: Person = {
      name: nextName,
      email: key,
      initials: initialsFrom(nextName),
      color: prev?.color ?? hashedColor(key),
      title: prev?.title,
      company: prev?.company,
      phone: prev?.phone,
      website: prev?.website,
      address: prev?.address,
      nameLocked: prev?.nameLocked,
      pictureURL: prev?.pictureURL,
    };
    people[key] = person;
    changed = true;
  }
  return changed ? { ...cache, people } : cache;
}

function richerName(current: string, incoming: string, email: string): string {
  const local = email.split("@")[0] ?? email;
  if (!incoming.trim()) return current;
  if (!current.trim() || current === email || current === local) return incoming;
  if (incoming.includes(" ") && !current.includes(" ")) return incoming;
  return current;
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
