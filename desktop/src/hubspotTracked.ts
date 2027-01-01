import type { CrmEmail, HubSpotKind } from "./desktopApi";
import { dedupeCrmEmails } from "./hubspotThreads";

/**
 * Tracked HubSpot threads: the user pins a record (contact/company/deal) or
 * a single email from the HubSpot Emails page, and the page re-fetches its
 * associated mail on open/refresh. Only the pin + a summary (latest subject,
 * activity time, count) persist locally — email bodies are never stored.
 */
export type HubSpotTrackedKind = HubSpotKind | "email";

export type HubSpotTrackedThread = {
  /** `${kind}:${id}` */
  key: string;
  kind: HubSpotTrackedKind;
  id: string;
  title: string;
  subtitle: string;
  trackedAt: number;
  /** Newest associated email time seen at last refresh; 0 when none/unknown. */
  lastActivityAt: number;
  emailCount: number;
  latestSubject: string;
  /** When the summary above was last refreshed from HubSpot. */
  refreshedAt: number;
};

export const HUBSPOT_TRACKED_KEY = "z8l-hubspot-tracked";
const MAX_TRACKED = 100;

export function trackedKey(kind: HubSpotTrackedKind, id: string): string {
  return `${kind}:${id}`;
}

function isKind(value: unknown): value is HubSpotTrackedKind {
  return value === "contact" || value === "company" || value === "deal" || value === "email";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function parseTrackedThreads(raw: string | null): HubSpotTrackedThread[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: HubSpotTrackedThread[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (!isKind(row.kind) || typeof row.id !== "string" || !row.id) continue;
      const key = trackedKey(row.kind, row.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        kind: row.kind,
        id: row.id,
        title: typeof row.title === "string" && row.title ? row.title : row.id,
        subtitle: typeof row.subtitle === "string" ? row.subtitle : "",
        trackedAt: num(row.trackedAt),
        lastActivityAt: num(row.lastActivityAt),
        emailCount: num(row.emailCount),
        latestSubject: typeof row.latestSubject === "string" ? row.latestSubject : "",
        refreshedAt: num(row.refreshedAt),
      });
    }
    return out.slice(0, MAX_TRACKED);
  } catch {
    return [];
  }
}

export function loadTrackedThreads(): HubSpotTrackedThread[] {
  try {
    return parseTrackedThreads(localStorage.getItem(HUBSPOT_TRACKED_KEY));
  } catch {
    return [];
  }
}

export function saveTrackedThreads(threads: HubSpotTrackedThread[]): void {
  try {
    localStorage.setItem(HUBSPOT_TRACKED_KEY, JSON.stringify(threads.slice(0, MAX_TRACKED)));
  } catch {
    /* ignore quota / private mode */
  }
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
  return {
    ...thread,
    emailCount: deduped.length,
    lastActivityAt: latest?.timestamp ?? 0,
    latestSubject: latest?.subject ?? "",
    refreshedAt: now,
  };
}

/** Pin (or re-pin) a thread; newest pin first. Existing summary is kept. */
export function trackThread(
  threads: HubSpotTrackedThread[],
  pin: { kind: HubSpotTrackedKind; id: string; title: string; subtitle: string },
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
    trackedAt: now,
    lastActivityAt: 0,
    emailCount: 0,
    latestSubject: "",
    refreshedAt: 0,
  };
  const next = summarizeTracked({ ...base, title: pin.title, subtitle: pin.subtitle }, emails, now);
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
