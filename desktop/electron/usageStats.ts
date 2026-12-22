import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";
import { readTelemetryState } from "./crashReporting.js";
import { fetchWithTimeout, type FetchImpl } from "./fetchTimeout.js";
import type { RelayConfig } from "./relayConfig.js";

/**
 * Opt-in usage statistics: aggregate daily counters, nothing else.
 *
 * Off by default (Settings › General › Usage statistics), separate from crash
 * reports, sharing the same anonymous install ID. While off, nothing is
 * accumulated at all — counters only exist for time the user had it on.
 * While on, the only things counted are the allowlisted counters below:
 * no addresses, subjects, content, thread ids, recipients or search queries
 * ever reach this module, and unknown plugin names are dropped, so no
 * free-form string can leave the machine.
 *
 * Counters accumulate per local day in <userData>/usage-stats.json and upload
 * as append-only batch rows to public.usage_stats (anon INSERT only):
 * completed days plus today's partial batch on launch / hourly / quit
 * (subtract-on-ack keeps one logical row per day across partial uploads). A day's counters are subtracted only after the server acks that
 * batch, so a failed upload retries next time and increments that land
 * during an upload are never lost. With no relay config (dev builds)
 * nothing accumulates and nothing uploads.
 */

/** Plugin names that may be counted. Add new plugins here when they ship. */
export const USAGE_PLUGINS = ["grok", "muse", "slack", "linear", "ticktick", "hubspot"] as const;
export type UsagePlugin = (typeof USAGE_PLUGINS)[number];

export type UsageEvent =
  | "emails_sent"
  | "emails_received"
  | "errors"
  | "launches"
  | "session_minutes"
  | { plugin: string };

export type DayCounters = {
  emails_sent: number;
  emails_received: number;
  errors: number;
  launches: number;
  session_minutes: number;
  plugins: Partial<Record<UsagePlugin, number>>;
};

export type UsageStatsDeps = {
  /** Directory holding usage-stats.json (userData). */
  dir: string;
  /** Shared telemetry state dir (crash-reports/), for the toggle + install ID. */
  telemetryDir: string;
  config: () => RelayConfig | null;
  appVersion: string;
  osVersion: string;
  /** Live column accepts `macos` or `ios`. This desktop app reports `macos`. */
  platform: string;
  fetchImpl?: FetchImpl;
  now?: () => number;
};

const MAX_LOCAL_DAYS = 90;

function countersPath(dir: string): string {
  return path.join(dir, "usage-stats.json");
}

/**
 * Cross-process lock for the counters file. The main app, a dev-restart
 * successor, and the quit-time mail watcher can briefly overlap; without a
 * lock their read-modify-write cycles clobber each other's increments
 * (observed: launches stuck at 1 and plugin counts vanishing across
 * restarts). Best-effort: a stale lock is broken, and if the lock cannot be
 * taken promptly the write proceeds unlocked rather than blocking the app.
 */
function withCountersLock<T>(dir: string, run: () => T): T {
  const lockDir = path.join(dir, "usage-stats.lock");
  let locked = false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const deadline = Date.now() + 2_000;
    for (;;) {
      try {
        fs.mkdirSync(lockDir);
        locked = true;
        break;
      } catch {
        try {
          if (Date.now() - fs.statSync(lockDir).mtimeMs > 10_000) {
            fs.rmSync(lockDir, { recursive: true, force: true });
            continue;
          }
        } catch { /* lock vanished; retry */ }
        if (Date.now() >= deadline) break;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  } catch { /* proceed unlocked */ }
  try {
    return run();
  } finally {
    if (locked) {
      try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

/** Local calendar day, YYYY-MM-DD. Counters roll over at the user's midnight. */
export function usageDayKey(now: number): string {
  const date = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function emptyDay(): DayCounters {
  return { emails_sent: 0, emails_received: 0, errors: 0, launches: 0, session_minutes: 0, plugins: {} };
}

function sanitizeDay(value: unknown): DayCounters {
  const day = emptyDay();
  if (!value || typeof value !== "object") return day;
  const raw = value as Record<string, unknown>;
  for (const key of ["emails_sent", "emails_received", "errors", "launches", "session_minutes"] as const) {
    const n = raw[key];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) day[key] = Math.floor(n);
  }
  const plugins = raw.plugins;
  if (plugins && typeof plugins === "object") {
    for (const name of USAGE_PLUGINS) {
      const n = (plugins as Record<string, unknown>)[name];
      if (typeof n === "number" && Number.isFinite(n) && n > 0) day.plugins[name] = Math.floor(n);
    }
  }
  return day;
}

export function readUsageCounters(dir: string): Record<string, DayCounters> {
  try {
    const parsed = JSON.parse(fs.readFileSync(countersPath(dir), "utf8")) as { days?: unknown };
    if (!parsed.days || typeof parsed.days !== "object") return {};
    const out: Record<string, DayCounters> = {};
    for (const [day, value] of Object.entries(parsed.days)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) out[day] = sanitizeDay(value);
    }
    return out;
  } catch {
    return {};
  }
}

function writeUsageCounters(dir: string, days: Record<string, DayCounters>): void {
  const keys = Object.keys(days).sort();
  const kept: Record<string, DayCounters> = {};
  for (const key of keys.slice(-MAX_LOCAL_DAYS)) {
    const day = days[key];
    const total =
      day.emails_sent + day.emails_received + day.errors + day.launches + day.session_minutes +
      Object.values(day.plugins).reduce((sum, n) => sum + (n ?? 0), 0);
    if (total > 0) kept[key] = day;
  }
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(countersPath(dir), JSON.stringify({ days: kept }));
}

/** Opting out deletes whatever had accumulated but not yet uploaded. */
export function clearUsageCounters(dir: string): void {
  try {
    withCountersLock(dir, () => fs.rmSync(countersPath(dir), { force: true }));
  } catch {
    /* ignore */
  }
}

function usageActive(deps: UsageStatsDeps): boolean {
  return deps.config() != null && readTelemetryState(deps.telemetryDir).usageEnabled;
}

/**
 * Count one event. Returns false (and writes nothing) when usage statistics
 * are off, unconfigured, or the plugin name is not allowlisted. Never throws.
 */
export function countUsage(deps: UsageStatsDeps, event: UsageEvent, amount = 1): boolean {
  try {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    if (typeof event === "object" && !(USAGE_PLUGINS as readonly string[]).includes(event.plugin)) return false;
    if (!usageActive(deps)) return false;
    return withCountersLock(deps.dir, () => {
    const days = readUsageCounters(deps.dir);
    const key = usageDayKey((deps.now ?? Date.now)());
    const day = days[key] ?? emptyDay();
    if (typeof event === "object") {
      const name = event.plugin as UsagePlugin;
      day.plugins[name] = (day.plugins[name] ?? 0) + Math.floor(amount);
    } else {
      day[event] += Math.floor(amount);
    }
    days[key] = day;
    writeUsageCounters(deps.dir, days);
    return true;
    });
  } catch {
    return false;
  }
}

/** One row of public.usage_stats, exactly as PostgREST receives it. */
export type UsageStatsPayload = {
  day: string;
  install_id: string;
  app_version: string;
  macos_version: string;
  platform: string;
  emails_sent: number;
  emails_received: number;
  errors: number;
  launches: number;
  session_minutes: number;
  plugin_grok: number;
  plugin_muse: number;
  plugin_slack: number;
  plugin_linear: number;
  plugin_ticktick: number;
  plugin_hubspot: number;
};

export function usagePayload(
  deps: UsageStatsDeps,
  day: string,
  counters: DayCounters,
  installId: string,
): UsageStatsPayload {
  return {
    day,
    install_id: installId,
    app_version: deps.appVersion.slice(0, 64),
    macos_version: deps.osVersion.slice(0, 64),
    platform: deps.platform.slice(0, 32),
    emails_sent: counters.emails_sent,
    emails_received: counters.emails_received,
    errors: counters.errors,
    launches: counters.launches,
    session_minutes: counters.session_minutes,
    plugin_grok: counters.plugins.grok ?? 0,
    plugin_muse: counters.plugins.muse ?? 0,
    plugin_slack: counters.plugins.slack ?? 0,
    plugin_linear: counters.plugins.linear ?? 0,
    plugin_ticktick: counters.plugins.ticktick ?? 0,
    plugin_hubspot: counters.plugins.hubspot ?? 0,
  };
}

function subtractDay(current: DayCounters, sent: DayCounters): DayCounters {
  const next = emptyDay();
  for (const key of ["emails_sent", "emails_received", "errors", "launches", "session_minutes"] as const) {
    next[key] = Math.max(0, current[key] - sent[key]);
  }
  for (const name of USAGE_PLUGINS) {
    const left = (current.plugins[name] ?? 0) - (sent.plugins[name] ?? 0);
    if (left > 0) next.plugins[name] = left;
  }
  return next;
}

export type UsageFlushResult = { sent: number; failed: number; pendingDays: number };

let flushing = false;

/**
 * Upload accumulated day batches, oldest first. Completed days always;
 * today's partial batch only with `includeToday` (launch/hourly/quit). Each batch is
 * subtracted from the local counters only after a 2xx ack. Never throws,
 * never overlaps itself.
 */
export async function flushUsageStats(
  deps: UsageStatsDeps,
  options: { includeToday?: boolean } = {},
): Promise<UsageFlushResult> {
  const result: UsageFlushResult = { sent: 0, failed: 0, pendingDays: 0 };
  if (flushing) return result;
  flushing = true;
  try {
    const config = deps.config();
    const state = readTelemetryState(deps.telemetryDir);
    if (!config || !state.usageEnabled || !state.installId) {
      if (Object.keys(readUsageCounters(deps.dir)).length > 0) {
        console.log(
          `[z8l] usage stats upload skipped: ${!config ? "no relay config" : !state.usageEnabled ? "opted out" : "no install id"}`,
        );
      }
      return result;
    }
    const today = usageDayKey((deps.now ?? Date.now)());
    const snapshot = readUsageCounters(deps.dir);
    const due = Object.keys(snapshot)
      .filter((day) => day < today || (options.includeToday && day === today))
      .sort();
    const fetchImpl = deps.fetchImpl ?? ((url, init) => fetch(url, init));
    for (const day of due) {
      try {
        const response = await fetchWithTimeout(
          fetchImpl,
          `${config.restUrl}/usage_stats`,
          {
            method: "POST",
            headers: {
              apikey: config.anonKey,
              Authorization: `Bearer ${config.anonKey}`,
              "Content-Type": "application/json",
              Prefer: "return=minimal",
            },
            body: JSON.stringify(usagePayload(deps, day, snapshot[day], state.installId)),
          },
          15_000,
          "Usage statistics upload",
        );
        if (!response.ok) throw new Error(`usage_stats insert failed: ${response.status}`);
        result.sent += 1;
        console.log(`[z8l] usage stats uploaded for ${day} (status ${response.status})`);
        // Subtract exactly what was acked; anything counted since stays.
        withCountersLock(deps.dir, () => {
          const current = readUsageCounters(deps.dir);
          if (current[day]) {
            current[day] = subtractDay(current[day], snapshot[day]);
            writeUsageCounters(deps.dir, current);
          }
        });
      } catch (error) {
        console.warn(
          `[z8l] usage stats upload failed for ${day}:`,
          error instanceof Error ? error.message : error,
        );
        result.failed += 1;
        break; // Offline or server down: keep the rest for next time, in order.
      }
    }
    result.pendingDays = Object.keys(readUsageCounters(deps.dir)).length;
    return result;
  } catch {
    return result;
  } finally {
    flushing = false;
  }
}

