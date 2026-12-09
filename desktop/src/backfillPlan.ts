/** Metadata reads are 40 units. The app spends 70 units a second, so a new thread takes about this long. */
export const SECONDS_PER_THREAD = 40 / 70;

/** A stored thread of snippets is about 2 KB, from this mailbox's own rows. */
export const BYTES_PER_THREAD = 2_000;

export const BACKFILL_THREAD_CHOICES = [1_000, 5_000, 10_000, 25_000, 50_000] as const;

export const BACKFILL_DAY_CHOICES = [
  { days: 30, label: "1 month" },
  { days: 90, label: "3 months" },
  { days: 180, label: "6 months" },
  { days: 365, label: "1 year" },
  { days: 730, label: "2 years" },
  { days: null, label: "All time" },
] as const;

/** No date cutoff. The fill stops when Gmail has no older mail. */
export const BACKFILL_ALL_THREADS = 1_000_000;

export type SyncFillTipInput = {
  have: number;
  goal: number;
  saved?: number;
  list?: string;
  cap?: number | null;
  until?: number | null;
  /** Oldest saved thread in this fill, epoch ms. Used to measure a date fill. */
  oldest?: number | null;
};

function syncSaved(fill: SyncFillTipInput): number {
  return Number.isFinite(fill.saved) ? Math.max(0, Math.floor(fill.saved ?? 0)) : Math.max(0, Math.floor(fill.have));
}

/** A chosen thread count. Null for a date or an all-time fill. */
function syncCap(fill: SyncFillTipInput): number | null {
  if (fill.cap != null && fill.cap > 0 && fill.cap < BACKFILL_ALL_THREADS) return fill.cap;
  if (fill.cap == null && fill.until == null && (BACKFILL_THREAD_CHOICES as readonly number[]).includes(fill.goal)) return fill.goal;
  return null;
}

/**
 * Percent for a thread cap or a date. Null for all time, which has no finish
 * and should use the sliding loading bar.
 */
export function syncFillPercent(fill: SyncFillTipInput, now = Date.now()): number | null {
  const cap = syncCap(fill);
  if (cap != null) return Math.min(100, Math.floor((syncSaved(fill) / cap) * 100));
  if (fill.until != null && Number.isFinite(fill.until)) {
    const span = now - fill.until;
    if (!(span > 0)) return 100;
    const oldest = fill.oldest;
    if (oldest == null || !Number.isFinite(oldest)) return 0;
    if (oldest <= fill.until) return 100;
    const covered = Math.max(0, now - oldest);
    return Math.max(0, Math.min(99, Math.floor((covered / span) * 100)));
  }
  return null;
}

/** Hover copy for the sidebar sync bar. */
export function syncFillTip(fill: SyncFillTipInput): { title: string; detail: string; aim: string } {
  const saved = syncSaved(fill);
  const list = fill.list?.trim() || "Mail";
  const title = `Downloading ${list}`;
  const detail = `${saved.toLocaleString("en-US")} ${saved === 1 ? "thread" : "threads"} saved`;
  const knownCap = syncCap(fill);
  if (knownCap != null) {
    return { title, detail, aim: `Toward ${knownCap.toLocaleString("en-US")}` };
  }
  if (fill.until != null && Number.isFinite(fill.until)) {
    const when = new Date(fill.until).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    return { title, detail, aim: `Back to ${when}` };
  }
  return { title, detail, aim: "Until Gmail runs out of older mail" };
}

export type BackfillPref =
  | { mode: "threads"; threads: number }
  | { mode: "days"; days: number | null };

export const DEFAULT_BACKFILL: BackfillPref = { mode: "threads", threads: 5_000 };

/** Sent with the prefetch so main knows when to stop and what the bar is aiming at. */
export type BackfillWire = {
  threads: number;
  beforeMs: number | null;
  goal: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export function sanitizeBackfill(value: unknown): BackfillPref {
  if (!value || typeof value !== "object") return DEFAULT_BACKFILL;
  const mode = (value as { mode?: unknown }).mode;
  if (mode === "days") {
    const days = (value as { days?: unknown }).days;
    const choice = BACKFILL_DAY_CHOICES.find((item) => item.days === days);
    return choice ? { mode: "days", days: choice.days } : DEFAULT_BACKFILL;
  }
  if (mode === "threads") {
    const threads = (value as { threads?: unknown }).threads;
    const choice = BACKFILL_THREAD_CHOICES.find((item) => item === threads);
    return choice ? { mode: "threads", threads: choice } : DEFAULT_BACKFILL;
  }
  return DEFAULT_BACKFILL;
}

/**
 * Threads per week across the dates already stored. Null until there is at least a week
 * of mail and enough threads to trust the average.
 */
export function threadsPerWeek(times: readonly number[]): number | null {
  const sorted = times.filter((time) => Number.isFinite(time)).sort((a, b) => a - b);
  if (sorted.length < 8) return null;
  const span = sorted[sorted.length - 1]! - sorted[0]!;
  if (span < WEEK_MS) return null;
  return sorted.length / (span / WEEK_MS);
}

export function backfillWire(pref: BackfillPref, have: number, times: readonly number[], now: number): BackfillWire {
  const held = Number.isFinite(have) && have > 0 ? Math.floor(have) : 0;
  if (pref.mode === "threads") {
    return { threads: pref.threads, beforeMs: null, goal: pref.threads };
  }
  if (pref.days == null) {
    return { threads: BACKFILL_ALL_THREADS, beforeMs: null, goal: held };
  }
  const perWeek = threadsPerWeek(times);
  const estimate = perWeek == null ? held : Math.max(held, Math.round(perWeek * (pref.days / 7)));
  return {
    threads: BACKFILL_ALL_THREADS,
    beforeMs: now - pref.days * DAY_MS,
    goal: Math.max(estimate, held),
  };
}

export function backfillEstimate(wire: BackfillWire, have: number): { additional: number; seconds: number; bytes: number } | null {
  const held = Number.isFinite(have) && have > 0 ? have : 0;
  if (wire.beforeMs != null && wire.goal <= held) return null;
  const additional = Math.max(0, Math.round(wire.goal - held));
  if (additional === 0) return null;
  return {
    additional,
    seconds: additional * SECONDS_PER_THREAD,
    bytes: additional * BYTES_PER_THREAD,
  };
}

export function formatBackfillTime(seconds: number): string {
  if (seconds < 90) return "about a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `about ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return `about ${days} days`;
}

export function formatBackfillSize(bytes: number): string {
  if (bytes < 900_000) return "under 1 MB";
  const mb = Math.round(bytes / 1_000_000);
  if (mb < 1000) return `about ${mb} MB`;
  return `about ${(mb / 1000).toFixed(1)} GB`;
}
