/**
 * Pinned threads, synced across devices through Supabase user_settings
 * (scope account:<email>, key threads.pinned) via the settings-sync engine.
 *
 * Local copy: one localStorage key holding a per-account ListValue so
 * unpin tombstones survive and conflicts merge like muted threads:
 *   { "ryan@example.com": { items: [{id, pinnedAt}], removed: [{id, at}] } }
 * The main-process mail cache (conversation.pinnedAt) stays the render
 * source; this module reconciles the two and migrates pre-sync local pins
 * up on first snapshot.
 */
export const PINNED_THREADS_KEY = "z8l.pinnedThreads";

export type PinnedItem = { id: string; pinnedAt: string };
export type PinnedList = { items: PinnedItem[]; removed: { id: string; at: string }[] };
export type PinnedByAccount = Record<string, PinnedList>;

const listeners = new Set<() => void>();

export function onPinnedThreadsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called by settings-sync apply after a remote write lands in localStorage. */
export function reloadPinnedThreads(): void {
  for (const listener of listeners) listener();
}

function normalizeList(value: unknown): PinnedList {
  const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const items: PinnedItem[] = [];
  const rawItems = obj && Array.isArray(obj.items) ? obj.items : Array.isArray(value) ? value : [];
  for (const item of rawItems) {
    if (typeof item === "string" && item.trim()) items.push({ id: item.trim(), pinnedAt: "" });
    else if (item && typeof item === "object") {
      const row = item as Record<string, unknown>;
      if (typeof row.id === "string" && row.id) {
        items.push({ id: row.id, pinnedAt: typeof row.pinnedAt === "string" ? row.pinnedAt : "" });
      }
    }
  }
  const removed: { id: string; at: string }[] = [];
  const rawRemoved = obj && Array.isArray(obj.removed) ? obj.removed : [];
  for (const item of rawRemoved) {
    if (item && typeof item === "object") {
      const row = item as Record<string, unknown>;
      if (typeof row.id === "string" && typeof row.at === "string") removed.push({ id: row.id, at: row.at });
    }
  }
  return { items, removed };
}

export function parsePinnedByAccount(raw: string | null | undefined): PinnedByAccount {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PinnedByAccount = {};
    for (const [email, value] of Object.entries(parsed as Record<string, unknown>)) {
      out[email.trim().toLowerCase()] = normalizeList(value);
    }
    return out;
  } catch {
    return {};
  }
}

export function readPinnedByAccount(): PinnedByAccount {
  try {
    return parsePinnedByAccount(localStorage.getItem(PINNED_THREADS_KEY));
  } catch {
    return {};
  }
}

function writePinnedByAccount(next: PinnedByAccount): void {
  try {
    localStorage.setItem(PINNED_THREADS_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked; main cache still has the pin */
  }
}

export function pinnedListFor(email: string): PinnedList | null {
  const key = email.trim().toLowerCase();
  if (!key) return null;
  return readPinnedByAccount()[key] ?? null;
}

/** Record a local pin/unpin so settings sync pushes it (tombstone on unpin). */
export function recordPinChange(email: string, id: string, pinnedAt: string | null): void {
  const key = email.trim().toLowerCase();
  if (!key || !id) return;
  const all = readPinnedByAccount();
  const list = all[key] ?? { items: [], removed: [] };
  if (pinnedAt) {
    list.items = [...list.items.filter((item) => item.id !== id), { id, pinnedAt }];
    list.removed = list.removed.filter((row) => row.id !== id || row.at >= pinnedAt);
  } else {
    const at = new Date().toISOString();
    list.items = list.items.filter((item) => item.id !== id);
    list.removed = [...list.removed.filter((row) => row.id !== id), { id, at }];
  }
  all[key] = list;
  writePinnedByAccount(all);
}

/**
 * Merge the synced list with the main cache's pinnedAt flags.
 * - No synced entry yet: migrate existing local pins up (returns seed list).
 * - Synced entry exists: it wins per-thread by timestamp — a tombstone
 *   newer than pinnedAt unpins; a synced item pins (even if main lacks it).
 * Returns the conversations to render plus main-cache writes to persist.
 */
export function reconcilePins<T extends { id: string; pinnedAt: string | null }>(
  conversations: T[],
  synced: PinnedList | null,
): { conversations: T[]; seed: PinnedList | null; mainWrites: { id: string; pinned: boolean }[] } {
  if (!synced) {
    const items = conversations
      .filter((c) => c.pinnedAt)
      .map((c) => ({ id: c.id, pinnedAt: c.pinnedAt as string }));
    return { conversations, seed: { items, removed: [] }, mainWrites: [] };
  }
  const itemById = new Map(synced.items.map((item) => [item.id, item.pinnedAt]));
  const tombById = new Map(synced.removed.map((row) => [row.id, row.at]));
  const mainWrites: { id: string; pinned: boolean }[] = [];
  const next = conversations.map((conversation) => {
    const syncedAt = itemById.get(conversation.id);
    const tomb = tombById.get(conversation.id);
    if (syncedAt !== undefined && (!tomb || syncedAt > tomb)) {
      const pinnedAt = syncedAt || conversation.pinnedAt || new Date(0).toISOString();
      if (!conversation.pinnedAt) mainWrites.push({ id: conversation.id, pinned: true });
      return conversation.pinnedAt === pinnedAt ? conversation : { ...conversation, pinnedAt };
    }
    if (tomb && conversation.pinnedAt && tomb >= conversation.pinnedAt) {
      mainWrites.push({ id: conversation.id, pinned: false });
      return { ...conversation, pinnedAt: null };
    }
    return conversation;
  });
  return { conversations: next, seed: null, mainWrites };
}

/** Seed/migrate: store a reconciled seed list for an account (first sync). */
export function seedPinnedList(email: string, seed: PinnedList): void {
  const key = email.trim().toLowerCase();
  if (!key) return;
  const all = readPinnedByAccount();
  if (all[key]) return;
  all[key] = seed;
  writePinnedByAccount(all);
}
