import { crmAttachmentCount } from "./crmAttachments";
import type { CrmEmail, HubSpotKind } from "./desktopApi";
import { dedupeCrmEmails, extractAddress, participantsOf } from "./hubspotThreads";

/**
 * Tracked HubSpot threads: the user pins a record (contact/company/deal) or
 * a single email from the HubSpot page, and the page re-fetches its
 * associated mail on open/refresh. Only the pin + a row summary (latest
 * subject/sender, participants, a one-line snippet, activity time, counts)
 * persist locally — full email bodies are never stored. The summary fields
 * are optional so pins saved before they existed still parse; they fill in
 * on the next refresh.
 */
export type HubSpotTrackedKind = HubSpotKind | "email";

export type HubSpotTrackedThread = {
  /** `${kind}:${id}` */
  key: string;
  kind: HubSpotTrackedKind;
  id: string;
  title: string;
  subtitle: string;
  /** Record row lines (company domain · industry, contact title · company,
   *  deal amount · stage / close date) so a record pin reads as itself,
   *  not as whatever email happened to be latest. */
  meta?: string;
  detail?: string;
  trackedAt: number;
  /** Newest associated email time seen at last refresh; 0 when none/unknown. */
  lastActivityAt: number;
  emailCount: number;
  latestSubject: string;
  /** Distinct participant addresses across the tracked mail, most frequent first. */
  participants?: string[];
  /** One-line snippet of the newest message, like an inbox row preview. */
  snippet?: string;
  /** Newest message's sender, for the row's sender line + avatar. */
  latestSender?: string;
  latestSenderEmail?: string;
  attachmentCount?: number;
  /** When the summary above was last refreshed from HubSpot. */
  refreshedAt: number;
};

export const HUBSPOT_TRACKED_KEY = "z8l-hubspot-tracked";
const MAX_TRACKED = 100;

export type HubSpotTrackedList = {
  items: HubSpotTrackedThread[];
  removed: { id: string; at: string }[];
};

const listeners = new Set<() => void>();

export function onHubSpotTrackedChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called by settings-sync apply after a remote write lands in localStorage. */
export function reloadHubSpotTracked(): void {
  for (const listener of listeners) listener();
}

function emitTracked(): void {
  for (const listener of listeners) listener();
}

function isoFromMs(ms: number): string {
  return ms > 0 ? new Date(ms).toISOString() : "";
}

export function trackedKey(kind: HubSpotTrackedKind, id: string): string {
  return `${kind}:${id}`;
}

function isKind(value: unknown): value is HubSpotTrackedKind {
  return value === "contact" || value === "company" || value === "deal" || value === "email";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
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

export function parseTrackedList(raw: string | null): HubSpotTrackedList {
  if (!raw) return { items: [], removed: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const itemsRaw = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as HubSpotTrackedList).items)
        ? (parsed as HubSpotTrackedList).items
        : [];
    const removed =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parseRemoved((parsed as HubSpotTrackedList).removed)
        : [];
    return { items: parseTrackedItems(itemsRaw), removed };
  } catch {
    return { items: [], removed: [] };
  }
}

export function parseTrackedThreads(raw: string | null): HubSpotTrackedThread[] {
  return parseTrackedList(raw).items;
}

function parseTrackedItems(parsed: unknown[]): HubSpotTrackedThread[] {
    const out: HubSpotTrackedThread[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (!isKind(row.kind)) continue;
      const recordId =
        typeof row.recordId === "string" && row.recordId
          ? row.recordId
          : typeof row.id === "string" && row.id.includes(":")
            ? row.id.slice(row.id.indexOf(":") + 1)
            : typeof row.id === "string"
              ? row.id
              : "";
      if (!recordId) continue;
      const key = trackedKey(row.kind, recordId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        kind: row.kind,
        id: recordId,
        title: typeof row.title === "string" && row.title ? row.title : recordId,
        subtitle: typeof row.subtitle === "string" ? row.subtitle : "",
        meta: typeof row.meta === "string" ? row.meta : undefined,
        detail: typeof row.detail === "string" ? row.detail : undefined,
        trackedAt: num(row.trackedAt),
        lastActivityAt: num(row.lastActivityAt),
        emailCount: num(row.emailCount),
        latestSubject: typeof row.latestSubject === "string" ? row.latestSubject : "",
        participants: Array.isArray(row.participants)
          ? row.participants
              .filter((value): value is string => typeof value === "string" && Boolean(value))
              .slice(0, 12)
          : undefined,
        snippet: typeof row.snippet === "string" ? row.snippet.slice(0, 160) : undefined,
        latestSender: typeof row.latestSender === "string" ? row.latestSender : undefined,
        latestSenderEmail:
          typeof row.latestSenderEmail === "string" ? row.latestSenderEmail : undefined,
        attachmentCount:
          typeof row.attachmentCount === "number" && Number.isFinite(row.attachmentCount)
            ? row.attachmentCount
            : undefined,
        refreshedAt: num(row.refreshedAt),
      });
    }
    return out.slice(0, MAX_TRACKED);
}

export function loadTrackedList(): HubSpotTrackedList {
  try {
    return parseTrackedList(localStorage.getItem(HUBSPOT_TRACKED_KEY));
  } catch {
    return { items: [], removed: [] };
  }
}

export function loadTrackedThreads(): HubSpotTrackedThread[] {
  return loadTrackedList().items;
}

export function writeTrackedList(list: HubSpotTrackedList): void {
  try {
    localStorage.setItem(
      HUBSPOT_TRACKED_KEY,
      JSON.stringify({
        items: list.items.slice(0, MAX_TRACKED),
        removed: list.removed,
      }),
    );
    emitTracked();
  } catch {
    /* ignore quota / private mode */
  }
}

export function saveTrackedThreads(threads: HubSpotTrackedThread[]): void {
  const prev = loadTrackedList();
  const next = threads.slice(0, MAX_TRACKED);
  const nextIds = new Set(next.map((thread) => thread.key));
  const now = new Date().toISOString();
  const removed = prev.removed.filter((row) => !nextIds.has(row.id));
  for (const item of prev.items) {
    if (!nextIds.has(item.key) && !removed.some((row) => row.id === item.key)) {
      removed.push({ id: item.key, at: now });
    }
  }
  writeTrackedList({ items: next, removed });
}

export function trackedListToCanonical(list: HubSpotTrackedList): HubSpotTrackedList & {
  items: Array<HubSpotTrackedThread & { id: string; addedAt: string }>;
} {
  return {
    items: list.items.map((thread) => ({
      ...thread,
      recordId: thread.id,
      id: thread.key,
      addedAt: isoFromMs(thread.trackedAt) || new Date(0).toISOString(),
    })),
    removed: list.removed,
  };
}

/** Summary fields derived from a fresh fetch of associated emails. */
export function summarizeTracked(
  thread: HubSpotTrackedThread,
  emails: CrmEmail[],
  now: number,
): HubSpotTrackedThread {
  // Count messages, not engagements: HubSpot logs the same email more than
  // once (BCC + sync), and the tracked row should match the thread view.
  const { emails: deduped } = dedupeCrmEmails(emails);
  const latest = [...deduped].sort((a, b) => b.timestamp - a.timestamp)[0];
  const counts = new Map<string, number>();
  for (const email of deduped) {
    for (const address of participantsOf(email)) {
      counts.set(address, (counts.get(address) ?? 0) + 1);
    }
  }
  return {
    ...thread,
    emailCount: deduped.length,
    lastActivityAt: latest?.timestamp ?? 0,
    latestSubject: latest?.subject ?? "",
    participants: [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12)
      .map(([address]) => address),
    snippet: latest ? latest.text.replace(/\s+/g, " ").trim().slice(0, 160) : "",
    latestSender: latest
      ? latest.fromName?.trim() || extractAddress(latest.from) || latest.from
      : "",
    latestSenderEmail: latest ? extractAddress(latest.from) : "",
    attachmentCount: deduped.reduce((sum, email) => sum + crmAttachmentCount(email), 0),
    refreshedAt: now,
  };
}

/** Pin (or re-pin) a thread; newest pin first. Existing summary is kept. */
export function trackThread(
  threads: HubSpotTrackedThread[],
  pin: {
    kind: HubSpotTrackedKind;
    id: string;
    title: string;
    subtitle: string;
    meta?: string;
    detail?: string;
  },
  emails: CrmEmail[],
  now: number,
): HubSpotTrackedThread[] {
  const key = trackedKey(pin.kind, pin.id);
  const existing = threads.find((thread) => thread.key === key);
  const base: HubSpotTrackedThread = existing ?? {
    key,
    kind: pin.kind,
    id: pin.id,
    title: pin.title,
    subtitle: pin.subtitle,
    meta: pin.meta,
    detail: pin.detail,
    trackedAt: now,
    lastActivityAt: 0,
    emailCount: 0,
    latestSubject: "",
    refreshedAt: 0,
  };
  const next = summarizeTracked(
    {
      ...base,
      title: pin.title,
      subtitle: pin.subtitle,
      meta: pin.meta ?? base.meta,
      detail: pin.detail ?? base.detail,
    },
    emails,
    now,
  );
  return [next, ...threads.filter((thread) => thread.key !== key)].slice(0, MAX_TRACKED);
}

export function untrackThread(
  threads: HubSpotTrackedThread[],
  key: string,
): HubSpotTrackedThread[] {
  return threads.filter((thread) => thread.key !== key);
}

/** Apply a refresh result for one thread, keeping list order stable. */
export function applyTrackedRefresh(
  threads: HubSpotTrackedThread[],
  key: string,
  emails: CrmEmail[],
  now: number,
): HubSpotTrackedThread[] {
  return threads.map((thread) =>
    thread.key === key ? summarizeTracked(thread, emails, now) : thread,
  );
}

/** Most recent activity first; never-refreshed pins keep pin order at the end. */
export function sortTrackedThreads(
  threads: HubSpotTrackedThread[],
): HubSpotTrackedThread[] {
  return [...threads].sort(
    (a, b) => b.lastActivityAt - a.lastActivityAt || b.trackedAt - a.trackedAt,
  );
}
