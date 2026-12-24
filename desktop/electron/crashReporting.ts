import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";
import { crashFingerprint, scrubLogTail, scrubText } from "./crashScrub.js";
import { fetchWithTimeout, type FetchImpl } from "./fetchTimeout.js";
import type { RelayConfig } from "./relayConfig.js";

/**
 * Opt-in crash reporting to Supabase (table `crash_reports`, anon INSERT only).
 *
 * Off by default. When the user turns it on in Settings › General › Crash
 * reports, a crash is scrubbed (see crashScrub.ts), written to an on-disk
 * queue under <userData>/crash-reports/, and uploaded opportunistically —
 * right after capture, on next launch, and hourly. Uploads never block the
 * app and every entry point here swallows its own errors: the crasher must
 * never crash. With no relay config (dev builds) reporting is a silent no-op.
 *
 * The anonymous install ID is a random UUID generated when the user opts in
 * to crash reports and/or usage statistics (usageStats.ts); both share it.
 * Turning crash reports off deletes queued reports. The ID itself is deleted
 * once both toggles are off, so opting back in starts with a fresh,
 * unlinkable ID.
 */

export const CRASH_QUEUE_MAX = 20;
export const CRASH_QUEUE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const CRASH_MAX_ATTEMPTS = 8;
export const CRASH_LOG_LINES = 50;

const MESSAGE_MAX = 1_000;
const STACK_MAX = 16_000;
const LOG_TAIL_MAX = 16_000;
const LOG_READ_BYTES = 256 * 1024;

/** Dev sessions must not pollute production stats: every telemetry row is tagged. */
export type TelemetryEnvironment = "development" | "production";

/** Packaged builds are production; anything run from a checkout is development. */
export function telemetryEnvironment(isPackaged: boolean): TelemetryEnvironment {
  return isPackaged ? "production" : "development";
}

export type CrashErrorType =
  | "main-uncaught"
  | "main-unhandled-rejection"
  | "renderer-error"
  | "render-process-gone";

/** One row of public.crash_reports, exactly as PostgREST receives it. */
export type CrashReportPayload = {
  occurred_at: string;
  app_version: string;
  macos_version: string;
  arch: string;
  platform: string;
  environment: TelemetryEnvironment;
  error_type: CrashErrorType;
  error_name: string | null;
  message: string | null;
  stack_trace: string | null;
  log_tail: string | null;
  fingerprint: string;
  install_id: string;
  source: string | null;
  native_minidump_present: boolean;
  native_minidump_at: string | null;
};

export type CrashCaptureInput = {
  errorType: CrashErrorType;
  /** The thrown value, when there is one. */
  error?: unknown;
  errorName?: string | null;
  message?: string | null;
  stack?: string | null;
  /** Where it happened, e.g. an error-boundary label. Scrubbed and capped. */
  source?: string | null;
  nativeMinidump?: { present: boolean; at: string | null } | null;
};

export type CrashReportingDeps = {
  /** <userData>/crash-reports */
  dir: string;
  /** Null in dev builds: reporting no-ops. */
  config: () => RelayConfig | null;
  appVersion: string;
  osVersion: string;
  arch: string;
  /** Live column accepts `macos` or `ios`. This desktop app reports `macos`. */
  platform: string;
  /** `development` for unpackaged/dev runs, `production` for packaged builds. */
  environment: TelemetryEnvironment;
  homeDir?: string | null;
  /** Path of the app log file, for the scrubbed tail. */
  logFile?: string | null;
  fetchImpl?: FetchImpl;
  now?: () => number;
  newId?: () => string;
};

export type TelemetryState = { crashEnabled: boolean; usageEnabled: boolean; installId: string | null };
type QueuedReport = {
  payload: CrashReportPayload;
  enqueuedAt: number;
  attempts: number;
  nextAttemptAt: number;
};

function statePath(dir: string): string {
  return path.join(dir, "state.json");
}

function queueDir(dir: string): string {
  return path.join(dir, "queue");
}

export function readTelemetryState(dir: string): TelemetryState {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath(dir), "utf8")) as Partial<TelemetryState> & {
      enabled?: unknown;
    };
    return {
      crashEnabled: parsed.crashEnabled === true || parsed.enabled === true,
      usageEnabled: parsed.usageEnabled === true,
      installId: typeof parsed.installId === "string" && parsed.installId ? parsed.installId : null,
    };
  } catch {
    return { crashEnabled: false, usageEnabled: false, installId: null };
  }
}

function writeTelemetryState(dir: string, state: TelemetryState): void {
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomic(statePath(dir), JSON.stringify(state));
}

function listQueued(dir: string): Array<{ file: string; report: QueuedReport }> {
  let names: string[];
  try {
    names = fs.readdirSync(queueDir(dir));
  } catch {
    return [];
  }
  const out: Array<{ file: string; report: QueuedReport }> = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(queueDir(dir), name);
    try {
      const report = JSON.parse(fs.readFileSync(file, "utf8")) as QueuedReport;
      if (report && typeof report === "object" && report.payload?.fingerprint) {
        out.push({ file, report });
      }
    } catch {
      // A torn or corrupt queue entry is dropped, never retried forever.
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
  return out.sort((a, b) => a.report.enqueuedAt - b.report.enqueuedAt);
}

function pruneQueue(dir: string, now: number): Array<{ file: string; report: QueuedReport }> {
  let queued = listQueued(dir);
  for (const entry of queued) {
    if (now - entry.report.enqueuedAt > CRASH_QUEUE_MAX_AGE_MS || entry.report.attempts >= CRASH_MAX_ATTEMPTS) {
      try {
        fs.rmSync(entry.file, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
  queued = listQueued(dir);
  while (queued.length > CRASH_QUEUE_MAX) {
    const oldest = queued.shift()!;
    try {
      fs.rmSync(oldest.file, { force: true });
    } catch {
      /* ignore */
    }
  }
  return queued;
}

/**
 * Apply a Settings toggle. Turning crash reports off deletes queued reports;
 * turning usage statistics off is handled by usageStats.ts deleting its
 * counters. The shared install ID is minted on first opt-in to either and
 * deleted when both are off. Publishing the same value again is a no-op, so
 * the renderer may publish prefs on every commit.
 */
export function setTelemetryEnabled(
  deps: CrashReportingDeps,
  kind: "crash" | "usage",
  enabled: boolean,
): TelemetryState {
  try {
    const state = readTelemetryState(deps.dir);
    const next: TelemetryState = {
      ...state,
      crashEnabled: kind === "crash" ? enabled : state.crashEnabled,
      usageEnabled: kind === "usage" ? enabled : state.usageEnabled,
    };
    if (next.crashEnabled === state.crashEnabled && next.usageEnabled === state.usageEnabled) {
      if ((next.crashEnabled || next.usageEnabled) && !next.installId) {
        next.installId = (deps.newId ?? randomUUID)();
        writeTelemetryState(deps.dir, next);
      }
      return next;
    }
    if (kind === "crash" && !enabled) {
      for (const entry of listQueued(deps.dir)) {
        try {
          fs.rmSync(entry.file, { force: true });
        } catch {
          /* ignore */
        }
      }
    }
    if (!next.crashEnabled && !next.usageEnabled) next.installId = null;
    else if (!next.installId) next.installId = (deps.newId ?? randomUUID)();
    writeTelemetryState(deps.dir, next);
    return next;
  } catch {
    return readTelemetryState(deps.dir);
  }
}

export function setCrashReportingEnabled(deps: CrashReportingDeps, enabled: boolean): TelemetryState {
  return setTelemetryEnabled(deps, "crash", enabled);
}

function describeError(input: CrashCaptureInput): { name: string | null; message: string | null; stack: string | null } {
  if (input.error instanceof Error) {
    return {
      name: input.errorName ?? input.error.name ?? null,
      message: input.message ?? input.error.message ?? null,
      stack: input.stack ?? input.error.stack ?? null,
    };
  }
  if (input.error !== undefined && input.message == null) {
    let text: string;
    try {
      text = typeof input.error === "string" ? input.error : JSON.stringify(input.error) ?? String(input.error);
    } catch {
      text = String(input.error);
    }
    return { name: input.errorName ?? null, message: text, stack: input.stack ?? null };
  }
  return { name: input.errorName ?? null, message: input.message ?? null, stack: input.stack ?? null };
}

function readLogTail(logFile: string | null | undefined, homeDir: string | null | undefined): string | null {
  if (!logFile) return null;
  try {
    const size = fs.statSync(logFile).size;
    const start = Math.max(0, size - LOG_READ_BYTES);
    const fd = fs.openSync(logFile, "r");
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      const tail = scrubLogTail(buffer.toString("utf8"), CRASH_LOG_LINES, { homeDir });
      return tail ? tail.slice(-LOG_TAIL_MAX) : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function buildCrashPayload(
  deps: CrashReportingDeps,
  input: CrashCaptureInput,
  installId: string,
  now: number,
): CrashReportPayload {
  const { name, message, stack } = describeError(input);
  const scrub = (value: string | null, max: number) =>
    value ? scrubText(value, { homeDir: deps.homeDir }).slice(0, max) || null : null;
  const scrubbedStack = scrub(stack, STACK_MAX);
  const scrubbedMessage = scrub(message, MESSAGE_MAX);
  return {
    occurred_at: new Date(now).toISOString(),
    app_version: deps.appVersion.slice(0, 64),
    macos_version: deps.osVersion.slice(0, 64),
    arch: deps.arch.slice(0, 32),
    platform: deps.platform.slice(0, 32),
    environment: deps.environment,
    error_type: input.errorType,
    error_name: scrub(name, 200),
    message: scrubbedMessage,
    stack_trace: scrubbedStack,
    log_tail: readLogTail(deps.logFile, deps.homeDir),
    fingerprint: crashFingerprint({
      errorType: input.errorType,
      errorName: name,
      message: scrubbedMessage,
      stack: scrubbedStack,
    }),
    install_id: installId,
    source: scrub(input.source ?? null, 80),
    native_minidump_present: input.nativeMinidump?.present === true,
    native_minidump_at: input.nativeMinidump?.at ?? null,
  };
}

/**
 * Scrub, fingerprint and queue one crash. Returns the payload, or null when
 * reporting is off, unconfigured, already queued (same fingerprint), or
 * anything at all went wrong. Never throws.
 */
export function captureCrash(deps: CrashReportingDeps, input: CrashCaptureInput): CrashReportPayload | null {
  try {
    if (!deps.config()) return null;
    const state = readTelemetryState(deps.dir);
    if (!state.crashEnabled) return null;
    const now = (deps.now ?? Date.now)();
    const installId = state.installId ?? (deps.newId ?? randomUUID)();
    if (!state.installId) writeTelemetryState(deps.dir, { ...state, installId });
    const payload = buildCrashPayload(deps, input, installId, now);
    const queued = pruneQueue(deps.dir, now);
    // One queued copy per distinct crash; a crash loop must not fill the queue.
    if (queued.some((entry) => entry.report.payload.fingerprint === payload.fingerprint)) return null;
    if (queued.length >= CRASH_QUEUE_MAX) return null;
    fs.mkdirSync(queueDir(deps.dir), { recursive: true });
    const report: QueuedReport = { payload, enqueuedAt: now, attempts: 0, nextAttemptAt: now };
    writeFileAtomic(
      path.join(queueDir(deps.dir), `${now}-${payload.fingerprint.slice(0, 12)}.json`),
      JSON.stringify(report),
    );
    return payload;
  } catch {
    return null;
  }
}

/** 30s, 1m, 2m, … capped at 6h. `random` is injectable for tests. */
export function crashRetryDelayMs(attempts: number, random: () => number = Math.random): number {
  const base = Math.min(6 * 60 * 60 * 1000, 30_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

export type CrashFlushResult = { sent: number; failed: number; queued: number };

let flushing = false;

/**
 * Upload every due queued report, oldest first. A report leaves the queue
 * only on a 2xx; failures back off and are dropped after CRASH_MAX_ATTEMPTS
 * or CRASH_QUEUE_MAX_AGE_MS. Never throws, never overlaps itself.
 */

/**
 * Insert one telemetry row. Until the `environment` column migration is
 * applied in Supabase, PostgREST rejects rows carrying it (PGRST204);
 * strip the tag and retry once so uploads keep working either side of the
 * migration instead of queueing/backing off for a schema change.
 */
export async function insertTelemetryRow(
  fetchImpl: FetchImpl,
  config: RelayConfig,
  table: "crash_reports" | "usage_stats",
  payload: Record<string, unknown>,
  label: string,
): Promise<Response> {
  const post = (body: Record<string, unknown>) =>
    fetchWithTimeout(
      fetchImpl,
      `${config.restUrl}/${table}`,
      {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${config.anonKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(body),
      },
      15_000,
      label,
    );
  const response = await post(payload);
  if (response.ok || !("environment" in payload)) return response;
  const detail = await response.clone().text().catch(() => "");
  if (!/environment|PGRST204/i.test(detail)) return response;
  const { environment: _dropped, ...withoutEnvironment } = payload;
  return post(withoutEnvironment);
}

export async function flushCrashQueue(deps: CrashReportingDeps): Promise<CrashFlushResult> {
  const result: CrashFlushResult = { sent: 0, failed: 0, queued: 0 };
  if (flushing) return result;
  flushing = true;
  try {
    const config = deps.config();
    if (!config || !readTelemetryState(deps.dir).crashEnabled) return result;
    const now = (deps.now ?? Date.now)();
    const fetchImpl = deps.fetchImpl ?? ((url, init) => fetch(url, init));
    for (const entry of pruneQueue(deps.dir, now)) {
      if (entry.report.nextAttemptAt > now) continue;
      try {
        const response = await insertTelemetryRow(
          fetchImpl,
          config,
          "crash_reports",
          { ...entry.report.payload },
          "Crash report upload",
        );
        if (!response.ok) throw new Error(`crash_reports insert failed: ${response.status}`);
        fs.rmSync(entry.file, { force: true });
        result.sent += 1;
        console.log(`[z8l] crash report uploaded (status ${response.status})`);
      } catch (error) {
        console.warn(
          "[z8l] crash report upload failed:",
          error instanceof Error ? error.message : error,
        );
        result.failed += 1;
        const attempts = entry.report.attempts + 1;
        try {
          if (attempts >= CRASH_MAX_ATTEMPTS) {
            fs.rmSync(entry.file, { force: true });
          } else {
            writeFileAtomic(
              entry.file,
              JSON.stringify({ ...entry.report, attempts, nextAttemptAt: now + crashRetryDelayMs(attempts) }),
            );
          }
        } catch {
          /* the queue file is best-effort */
        }
      }
    }
    result.queued = listQueued(deps.dir).length;
    return result;
  } catch {
    return result;
  } finally {
    flushing = false;
  }
}
