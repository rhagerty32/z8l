/**
 * Tracked GoHighLevel contacts: pins plus a short row summary. Full email
 * bodies stay on GoHighLevel and are fetched on open. The list syncs as
 * `gohighlevel.tracked` with tombstones so an untrack reaches other Macs.
 */

export const GOHIGHLEVEL_TRACKED_KEY = "z8l.gohighlevelTrackedContacts";
const MAX_TRACKED = 100;

export type GoHighLevelTrackedContact = {
  id: string;
  name: string;
  email: string;
  companyName: string;
  tags: string[];
  trackedAt?: number;
};

export type GoHighLevelTrackedList = {
  items: GoHighLevelTrackedContact[];
  removed: { id: string; at: string }[];
};

const listeners = new Set<() => void>();

export function onGoHighLevelTrackedChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reloadGoHighLevelTracked(): void {
  for (const listener of listeners) listener();
}

function emitTracked(): void {
  for (const listener of listeners) listener();
}

function parseRemoved(raw: unknown): { id: string; at: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { id: string; at: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id === "string" && row.id && typeof row.at === "string" && row.at) {
      out.push({ id: row.id, at: row.at });
    }
  }
  return out;
}

function parseContact(item: unknown): GoHighLevelTrackedContact | null {
  if (!item || typeof item !== "object") return null;
  const row = item as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id || typeof row.email !== "string") return null;
  return {
    id: row.id,
    name: typeof row.name === "string" ? row.name : "",
    email: row.email,
    companyName: typeof row.companyName === "string" ? row.companyName : "",
    tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === "string") : [],
    trackedAt: typeof row.trackedAt === "number" && Number.isFinite(row.trackedAt) ? row.trackedAt : undefined,
  };
}

export function parseGoHighLevelTrackedList(raw: string | null): GoHighLevelTrackedList {
  if (!raw) return { items: [], removed: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const itemsRaw = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as GoHighLevelTrackedList).items)
        ? (parsed as GoHighLevelTrackedList).items
        : [];
    const items: GoHighLevelTrackedContact[] = [];
    const seen = new Set<string>();
    for (const item of itemsRaw) {
      const contact = parseContact(item);
      if (!contact || seen.has(contact.id)) continue;
      seen.add(contact.id);
      items.push(contact);
      if (items.length >= MAX_TRACKED) break;
    }
    const removed =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parseRemoved((parsed as GoHighLevelTrackedList).removed)
        : [];
    return { items, removed };
  } catch {
    return { items: [], removed: [] };
  }
}

export function loadGoHighLevelTrackedList(): GoHighLevelTrackedList {
  try {
    return parseGoHighLevelTrackedList(localStorage.getItem(GOHIGHLEVEL_TRACKED_KEY));
  } catch {
    return { items: [], removed: [] };
  }
}

export function loadGoHighLevelTracked(): GoHighLevelTrackedContact[] {
  return loadGoHighLevelTrackedList().items;
}

export function writeGoHighLevelTrackedList(list: GoHighLevelTrackedList): void {
  try {
    localStorage.setItem(
      GOHIGHLEVEL_TRACKED_KEY,
      JSON.stringify({
        items: list.items.slice(0, MAX_TRACKED),
        removed: list.removed,
      }),
    );
    emitTracked();
  } catch {
    /* ignore */
  }
}

export function saveGoHighLevelTracked(contacts: GoHighLevelTrackedContact[]): void {
  const prev = loadGoHighLevelTrackedList();
  const nowMs = Date.now();
  const next = contacts.slice(0, MAX_TRACKED).map((contact) => ({
    ...contact,
    trackedAt: contact.trackedAt && contact.trackedAt > 0 ? contact.trackedAt : nowMs,
  }));
  const nextIds = new Set(next.map((contact) => contact.id));
  const now = new Date(nowMs).toISOString();
  const removed = prev.removed.filter((row) => !nextIds.has(row.id));
  for (const item of prev.items) {
    if (!nextIds.has(item.id) && !removed.some((row) => row.id === item.id)) {
      removed.push({ id: item.id, at: now });
    }
  }
  writeGoHighLevelTrackedList({ items: next, removed });
}

export function gohighlevelTrackedListToCanonical(list: GoHighLevelTrackedList): {
  items: Array<GoHighLevelTrackedContact & { addedAt: string }>;
  removed: { id: string; at: string }[];
} {
  return {
    items: list.items.map((contact) => ({
      ...contact,
      addedAt:
        contact.trackedAt && contact.trackedAt > 0
          ? new Date(contact.trackedAt).toISOString()
          : new Date(0).toISOString(),
    })),
    removed: list.removed,
  };
}
