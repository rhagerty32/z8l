import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";
import type { NerdEvent } from "./advancedStatsTypes.js";

export type { NerdEvent };

/**
 * Local-only counters for Stats for nerds › Advanced stats.
 *
 * Some stats have no historical source (send undo rate, draft acceptance,
 * dictation minutes, search queries, inbox-zero days): nothing in
 * mail.sqlite records them. Those are counted from the day this file is
 * first created, in <userData>/nerd-counters.json, and the UI labels them
 * "since <date>" honestly. This file is never uploaded, never read by
 * telemetry, and holds only aggregate counts — no addresses, subjects,
 * queries, or message ids. Events are allowlisted so no free-form string
 * can ever land in it.
 */

export const NERD_EVENTS: readonly NerdEvent[] = [
  "search_query",
  "search_answer_click",
  "send_enqueued",
  "send_undone",
  "send_sent",
  "send_failed",
  "send_offline",
  "send_scheduled",
  "ai_draft_generated",
  "ai_draft_inserted",
  "ai_summary_generated",
  "dictation_session",
  "dictation_ms",
  "dictation_words",
] as const;

export const NERD_LATENCIES = ["send_buffer_ms", "send_transport_ms"] as const;
export type NerdLatency = (typeof NERD_LATENCIES)[number];

/** Latency histogram edges (ms). Buckets are [edge[i], edge[i+1]) plus overflow. */
export const LATENCY_EDGES_MS = [1_000, 3_000, 5_000, 6_000, 8_000, 15_000, 30_000, 60_000] as const;

export type LatencyAgg = { count: number; sumMs: number; maxMs: number; buckets: number[] };

export type NerdCounters = {
  /** Epoch ms this file was first created. The honest "since" date. */
  since: number;
  totals: Partial<Record<NerdEvent, number>>;
  /** Local day YYYY-MM-DD → event → count. Pruned to the last 400 days. */
  days: Record<string, Partial<Record<NerdEvent, number>>>;
  latency: Partial<Record<NerdLatency, LatencyAgg>>;
  /** Local day → primary-inbox snapshot, for inbox-zero streaks. */
  inboxDays: Record<string, { inbox: number; unread: number }>;
};

const MAX_DAYS = 400;

export function nerdCountersPath(dir: string): string {
  return path.join(dir, "nerd-counters.json");
}

export function nerdDayKey(now: number): string {
  const date = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function emptyCounters(now: number): NerdCounters {
  return { since: now, totals: {}, days: {}, latency: {}, inboxDays: {} };
}

function sanitize(raw: unknown, now: number): NerdCounters {
  if (!raw || typeof raw !== "object") return emptyCounters(now);
  const input = raw as Record<string, unknown>;
  const out = emptyCounters(typeof input.since === "number" && input.since > 0 ? input.since : now);
  const totals = input.totals as Record<string, unknown> | undefined;
  for (const event of NERD_EVENTS) {
    const value = totals?.[event];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) out.totals[event] = Math.floor(value);
  }
  const days = input.days as Record<string, Record<string, unknown>> | undefined;
  if (days && typeof days === "object") {
    for (const [day, counts] of Object.entries(days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !counts || typeof counts !== "object") continue;
      const kept: Partial<Record<NerdEvent, number>> = {};
      for (const event of NERD_EVENTS) {
        const value = counts[event];
        if (typeof value === "number" && Number.isFinite(value) && value > 0) kept[event] = Math.floor(value);
      }
      if (Object.keys(kept).length > 0) out.days[day] = kept;
    }
  }
  const latency = input.latency as Record<string, Record<string, unknown>> | undefined;
  for (const key of NERD_LATENCIES) {
    const agg = latency?.[key];
    if (!agg || typeof agg !== "object") continue;
    const buckets = Array.isArray(agg.buckets)
      ? agg.buckets.slice(0, LATENCY_EDGES_MS.length + 1).map((n) => (typeof n === "number" && n > 0 ? Math.floor(n) : 0))
      : [];
    while (buckets.length < LATENCY_EDGES_MS.length + 1) buckets.push(0);
    out.latency[key] = {
      count: typeof agg.count === "number" && agg.count > 0 ? Math.floor(agg.count) : 0,
      sumMs: typeof agg.sumMs === "number" && agg.sumMs > 0 ? agg.sumMs : 0,
      maxMs: typeof agg.maxMs === "number" && agg.maxMs > 0 ? agg.maxMs : 0,
      buckets,
    };
  }
  const inboxDays = input.inboxDays as Record<string, Record<string, unknown>> | undefined;
  if (inboxDays && typeof inboxDays === "object") {
    for (const [day, snap] of Object.entries(inboxDays)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !snap || typeof snap !== "object") continue;
      const inbox = snap.inbox;
      const unread = snap.unread;
      if (typeof inbox === "number" && Number.isFinite(inbox) && inbox >= 0) {
        out.inboxDays[day] = {
          inbox: Math.floor(inbox),
          unread: typeof unread === "number" && unread > 0 ? Math.floor(unread) : 0,
        };
      }
    }
  }
  return out;
}

export function readNerdCounters(dir: string, now = Date.now()): NerdCounters {
  try {
    return sanitize(JSON.parse(fs.readFileSync(nerdCountersPath(dir), "utf8")), now);
  } catch {
    return emptyCounters(now);
  }
}

function prune(counters: NerdCounters): void {
  for (const map of [counters.days, counters.inboxDays]) {
    const keys = Object.keys(map).sort();
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete map[key];
  }
}

function save(dir: string, counters: NerdCounters): void {
  prune(counters);
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(nerdCountersPath(dir), JSON.stringify(counters));
}

/** Count one allowlisted event. Never throws: stats must not break the app. */
export function recordNerdEvent(dir: string, event: NerdEvent, value = 1, now = Date.now()): void {
  try {
    if (!NERD_EVENTS.includes(event)) return;
    const amount = Math.floor(value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return;
    const counters = readNerdCounters(dir, now);
    counters.totals[event] = (counters.totals[event] ?? 0) + amount;
    const day = nerdDayKey(now);
    const counts = counters.days[day] ?? {};
    counts[event] = (counts[event] ?? 0) + amount;
    counters.days[day] = counts;
    save(dir, counters);
  } catch {
    /* local stats are best-effort */
  }
}

export function recordNerdLatency(dir: string, key: NerdLatency, ms: number, now = Date.now()): void {
  try {
    if (!NERD_LATENCIES.includes(key) || !Number.isFinite(ms) || ms < 0 || ms > 86_400_000) return;
    const counters = readNerdCounters(dir, now);
    const agg = counters.latency[key] ?? {
      count: 0,
      sumMs: 0,
      maxMs: 0,
      buckets: Array.from({ length: LATENCY_EDGES_MS.length + 1 }, () => 0),
    };
    agg.count += 1;
    agg.sumMs += ms;
    agg.maxMs = Math.max(agg.maxMs, ms);
    let bucket = LATENCY_EDGES_MS.findIndex((edge) => ms < edge);
    if (bucket < 0) bucket = LATENCY_EDGES_MS.length;
    agg.buckets[bucket] = (agg.buckets[bucket] ?? 0) + 1;
    counters.latency[key] = agg;
    save(dir, counters);
  } catch {
    /* local stats are best-effort */
  }
}

/**
 * One primary-inbox snapshot for today. The day keeps the *lowest* inbox
 * count seen, so hitting inbox zero at any point in the day counts — that
 * is the streak people mean. Unread tracks the same moment.
 */
export function recordInboxDay(dir: string, inbox: number, unread: number, now = Date.now()): void {
  try {
    if (!Number.isFinite(inbox) || inbox < 0) return;
    const counters = readNerdCounters(dir, now);
    const day = nerdDayKey(now);
    const existing = counters.inboxDays[day];
    if (existing && existing.inbox <= inbox) return;
    counters.inboxDays[day] = { inbox: Math.floor(inbox), unread: Math.max(0, Math.floor(unread) || 0) };
    save(dir, counters);
  } catch {
    /* local stats are best-effort */
  }
}
