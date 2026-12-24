/**
 * PostHog analytics (no SDK): allowlisted events, sanitized properties,
 * batched POSTs to /batch/. The project API key (phc_…) is a public client
 * key, safe to ship like the Supabase anon key. Personal API keys (phx_…)
 * must never go in the app.
 *
 * Privacy contract — this module is the enforcement point, including for
 * untrusted renderer input arriving over IPC:
 * - Only events in ANALYTICS_EVENTS are ever sent; anything else is dropped.
 * - Only allowlisted property keys survive. Mail content, subjects, sender /
 *   recipient addresses, search queries, thread/message IDs, URLs, file
 *   paths, error messages and stacks have no allowlisted key and are dropped.
 * - String values must match a strict enum pattern (single token, no spaces,
 *   no "@", no "."), so free-form text cannot ride along even under an
 *   allowlisted key. Numbers must be finite; booleans pass as-is.
 * - Super properties (environment/version/platform/os/session_id) are set
 *   here and cannot be spoofed or overridden by callers.
 * - PostHog's starter/web dashboards count $pageview (active users, DAU/
 *   WAU, views, and sessions-with-a-view), while native-app analytics use
 *   $screen/$screen_name. screen_viewed, settings_opened and app_launched
 *   therefore also emit companion $screen + $pageview events (enum screen
 *   names only, synthetic z8l:// URLs) so both dashboard families agree
 *   with Activity instead of showing zeros. $session_id is UUIDv7, the
 *   format PostHog's session aggregation expects, and
 *   $process_person_profile:true makes the anonymous install ID a person
 *   profile so unique-user math has a person to count.
 *
 * Inert unless a key is configured AND usage-statistics opt-in is on — same
 * consent gate as usageStats, same anonymous install ID as distinct_id.
 * Opting out drops anything still queued. Nothing here ever throws.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readTelemetryState, type TelemetryEnvironment } from "./crashReporting.js";

export type PosthogConfig = { apiKey: string; host: string };

/** Null unless a plausible project key is set. Host defaults to PostHog US cloud. */
export function parsePosthogConfig(
  apiKey: string | null | undefined,
  host: string | null | undefined,
): PosthogConfig | null {
  const key = apiKey?.trim();
  if (!key || !key.startsWith("phc_") || /\s/.test(key)) return null;
  const rawHost = host?.trim() || "https://us.i.posthog.com";
  let url: URL;
  try {
    url = new URL(rawHost);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return { apiKey: key, host: url.origin };
}

/** The complete event taxonomy. Adding an event means adding it here first. */
export const ANALYTICS_EVENTS = [
  "app_launched",
  "session_started",
  "session_ended",
  "feature_used",
  "email_sent",
  "email_received",
  "error_occurred",
  "performance",
  "onboarding_step",
  "update_checked",
  "update_available",
  "update_installed",
  "device_sync_paired",
  "settings_opened",
  "setting_changed",
  "view_switched",
  "search_performed",
  "screen_viewed",
  "compose_started",
  "thread_opened",
  "shortcut_used",
  "session_heartbeat",
] as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

const ANALYTICS_EVENT_SET: ReadonlySet<string> = new Set(ANALYTICS_EVENTS);

export function isAnalyticsEvent(event: unknown): event is AnalyticsEvent {
  return typeof event === "string" && ANALYTICS_EVENT_SET.has(event);
}

export type AnalyticsPropertyValue = string | number | boolean;

export type SanitizedAnalyticsEvent = {
  event: AnalyticsEvent;
  properties: Record<string, AnalyticsPropertyValue>;
};

/** Single enum token: "scheduled_send", "ticktick", "TypeError". No spaces/@/. */
const ENUM_VALUE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** "0.1.46", "v1.2", "1.2.3-beta.1" — for update version properties only. */
const VERSION_VALUE = /^v?\d+(?:\.\d+){0,3}(?:[-.][A-Za-z0-9]+)?$/;

const MAX_ANALYTICS_PROPERTIES = 20;
const MAX_NUMBER_MAGNITUDE = 1_000_000_000;

/** Keys whose string value must be an enum token. */
const STRING_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "feature",
  "setting",
  "view",
  "theme",
  "plugin",
  "step",
  "error_type",
  "action",
  "source",
  "surface",
  "tab",
  "section",
  "category",
  "kind",
  "mode",
  "method",
  "result",
  "outcome",
  "status",
  "state",
  "reason",
  "provider",
  "channel",
  "metric",
  "operation",
  "phase",
  "trigger",
  "choice",
  "option",
  "sync_type",
  "from_view",
  "to_view",
  "previous_view",
  "screen",
  "shortcut",
]);

/** Keys whose string value must look like a version number. */
const VERSION_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "update_version",
  "from_version",
  "to_version",
]);

const NUMBER_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "count",
  "item_count",
  "result_count",
  "recipient_count",
  "attachment_count",
  "thread_count",
  "message_count",
  "queue_size",
  "duration_ms",
  "duration_seconds",
  "session_duration_seconds",
  "elapsed_ms",
  "latency_ms",
  "step_index",
  "total_steps",
  "attempt",
  "http_status",
  "error_code",
  "size_bytes",
  "memory_mb",
  "cpu_percent",
  "fps",
  "launch_count",
  "days_since_launch",
  "startup_ms",
  "duration_s",
  "query_length",
  "peer_count",
]);

const BOOLEAN_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "enabled",
  "success",
  "ok",
  "first_launch",
  "is_first_launch",
  "has_attachments",
  "scheduled",
  "offline",
  "cached",
  "completed",
  "skipped",
  "paired",
  "retrying",
  "opted_in",
]);

function sanitizeProperty(key: string, value: unknown): AnalyticsPropertyValue | undefined {
  // "value" is the one flexible key (a setting's new value): enum token,
  // finite number, or boolean — still never free-form text.
  if (typeof value === "string") {
    if (VERSION_PROPERTY_KEYS.has(key)) return VERSION_VALUE.test(value) ? value : undefined;
    if (STRING_PROPERTY_KEYS.has(key) || key === "value") {
      return ENUM_VALUE.test(value) ? value : undefined;
    }
    return undefined;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return undefined;
    if (NUMBER_PROPERTY_KEYS.has(key) || key === "value") {
      return Math.max(-MAX_NUMBER_MAGNITUDE, Math.min(MAX_NUMBER_MAGNITUDE, value));
    }
    return undefined;
  }
  if (typeof value === "boolean") {
    if (BOOLEAN_PROPERTY_KEYS.has(key) || key === "value") return value;
    return undefined;
  }
  return undefined;
}

/**
 * Validate an event + properties from any source (main-process callers and
 * untrusted renderer IPC alike). Returns null for a non-allowlisted event;
 * otherwise the event with only allowlisted, type-checked properties.
 * Reserved super-property keys (environment, version, platform, os,
 * session_id, $-prefixed) are not allowlisted, so callers cannot spoof them.
 */
export function sanitizeAnalyticsEvent(
  event: unknown,
  properties?: unknown,
): SanitizedAnalyticsEvent | null {
  if (!isAnalyticsEvent(event)) return null;
  const clean: Record<string, AnalyticsPropertyValue> = {};
  if (properties !== null && typeof properties === "object" && !Array.isArray(properties)) {
    for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
      if (Object.keys(clean).length >= MAX_ANALYTICS_PROPERTIES) break;
      const sanitized = sanitizeProperty(key, value);
      if (sanitized !== undefined) clean[key] = sanitized;
    }
  }
  return { event, properties: clean };
}

export type PosthogDeps = {
  config: () => PosthogConfig | null;
  telemetryDir: string;
  appVersion: string;
  osVersion: string;
  environment: TelemetryEnvironment;
  /** Defaults to a per-process random UUID (see posthogSessionId). */
  sessionId?: string;
  fetchFn?: typeof fetch;
};

let defaultSessionId: string | null = null;

/**
 * UUIDv7 (48-bit ms timestamp + random). PostHog SDKs mint $session_id /
 * $insert_id as UUIDv7 and its sessions aggregation keys off that format;
 * a v4 UUID can land in Activity yet never form a countable session.
 */
export function uuidV7(nowMs: number = Date.now()): string {
  const bytes = randomBytes(16);
  let ts = BigInt(Math.max(0, Math.floor(nowMs)));
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** One anonymous session ID per app process, shared by every capture path. */
export function posthogSessionId(): string {
  defaultSessionId ??= uuidV7();
  return defaultSessionId;
}

/** Attached to every event, after sanitization, so callers cannot override. */
function superProperties(
  deps: PosthogDeps,
  installId?: string,
  sessionIdOverride?: string,
): Record<string, string | boolean> {
  const sessionId = sessionIdOverride ?? deps.sessionId ?? posthogSessionId();
  return {
    environment: deps.environment,
    version: deps.appVersion,
    $app_version: deps.appVersion,
    platform: "macos",
    os: "macOS",
    $os: "macOS",
    os_version: deps.osVersion,
    $os_version: deps.osVersion,
    session_id: sessionId,
    $session_id: sessionId,
    $window_id: sessionId,
    $insert_id: uuidV7(),
    $device_type: "Desktop",
    $lib: "z8l-desktop",
    $lib_version: deps.appVersion,
    // Anonymous install ID, but DO process a person profile: without it
    // unique/active-user (DAU/WAU) math has no person to count.
    $is_identified: false,
    $process_person_profile: true,
    // Desktop app: IP geolocation is noise + a privacy liability. SDKs
    // expose this as disableGeoip; the capture-level equivalent:
    $geoip_disable: true,
    ...(installId ? { $device_id: installId } : {}),
  };
}

type CompanionEvent = {
  event: string;
  properties: Record<string, unknown>;
};

export type CompanionContext = {
  appVersion: string;
  osVersion: string;
  environment: TelemetryEnvironment;
  timestamp: string;
};

/**
 * Dashboard-convention companions for view-like events. The original
 * custom event is always sent unchanged; these are additions:
 * - $screen + $screen_name: native-app screen view convention.
 * - $pageview + $pathname/$current_url/$host: what PostHog's starter and
 *   web dashboards actually query for active users, DAU/WAU, views and
 *   sessions. Screen names are sanitized enum tokens, so the synthetic
 *   z8l:// URL can never carry mail content or a real path.
 * app_launched counts as viewing the app screen, so a launch with no
 * navigation still registers as an active user / session / view.
 */
export function companionEvents(
  sanitized: SanitizedAnalyticsEvent,
  context?: CompanionContext,
): CompanionEvent[] {
  const extra: CompanionEvent[] = [];
  if (sanitized.event === "app_launched" && context) {
    // Standard identify: person profile carries current app/os/env so
    // cohorts + breakdowns work; $set_once keeps first-seen. Anonymous
    // install ID only — no name/email ever.
    extra.push({
      event: "$identify",
      properties: {
        $set: {
          app_version: context.appVersion,
          os: "macOS",
          os_version: context.osVersion,
          platform: "macos",
          environment: context.environment,
        },
        $set_once: {
          first_app_version: context.appVersion,
          first_seen_at: context.timestamp,
        },
      },
    });
  }
  if (sanitized.event === "error_occurred") {
    // Error Tracking groups $exception by fingerprint. Type only: the
    // message/stack stay in the scrubbed crash pipeline, never PostHog.
    const type =
      typeof sanitized.properties.error_type === "string"
        ? sanitized.properties.error_type
        : "error";
    extra.push({
      event: "$exception",
      properties: {
        error_type: type,
        $exception_level: "error",
        $exception_fingerprint: type,
        $exception_list: [
          { type, value: type, mechanism: { handled: true, synthetic: true } },
        ],
      },
    });
  }
  if (sanitized.event === "session_ended") {
    extra.push({
      event: "$pageleave",
      properties: {
        screen: "app",
        $screen_name: "app",
        $pathname: "/app",
        $current_url: "z8l://app/app",
        $host: "z8l.app",
        ...(typeof sanitized.properties.duration_s === "number"
          ? { duration_s: sanitized.properties.duration_s }
          : {}),
      },
    });
  }
  let screen: string | null = null;
  if (sanitized.event === "app_launched") screen = "app";
  else if (sanitized.event === "screen_viewed" || sanitized.event === "settings_opened") {
    const value = sanitized.properties.screen;
    screen =
      typeof value === "string"
        ? sanitized.event === "settings_opened"
          ? `settings_${value}`
          : value
        : null;
  }
  if (!screen) return extra;
  return [
    ...extra,
    { event: "$screen", properties: { screen, $screen_name: screen } },
    {
      event: "$pageview",
      properties: {
        screen,
        $screen_name: screen,
        $pathname: `/${screen}`,
        $current_url: `z8l://app/${screen}`,
        $host: "z8l.app",
        $title: screen,
      },
    },
  ];
}

/** Config + install ID, or null when unconfigured or usage opt-in is off. */
function activeGate(deps: PosthogDeps): { config: PosthogConfig; installId: string } | null {
  const config = deps.config();
  if (!config) return null;
  const state = readTelemetryState(deps.telemetryDir);
  if (!state.usageEnabled || !state.installId) return null;
  return { config, installId: state.installId };
}

/**
 * Fire-and-forget single-event capture via /capture/. Never throws; false
 * when the event is not allowlisted, unconfigured, or opted out. Prefer the
 * batcher for anything beyond one-off launch events.
 */
export async function capturePosthogEvent(
  deps: PosthogDeps,
  event: string,
  properties: Record<string, unknown> = {},
): Promise<boolean> {
  try {
    const sanitized = sanitizeAnalyticsEvent(event, properties);
    if (!sanitized) return false;
    const gate = activeGate(deps);
    if (!gate) return false;
    const fetchFn = deps.fetchFn ?? fetch;
    const timestamp = new Date().toISOString();
    const events = [
      { event: sanitized.event as string, properties: sanitized.properties },
      ...companionEvents(sanitized, {
        appVersion: deps.appVersion,
        osVersion: deps.osVersion,
        environment: deps.environment,
        timestamp,
      }),
    ];
    let ok = true;
    for (const entry of events) {
      const response = await fetchFn(`${gate.config.host}/capture/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: gate.config.apiKey,
          event: entry.event,
          distinct_id: gate.installId,
          properties: { ...entry.properties, ...superProperties(deps, gate.installId) },
          timestamp,
          sent_at: timestamp,
        }),
      });
      ok = response.ok && ok;
    }
    return ok;
  } catch {
    return false;
  }
}

export const POSTHOG_FLUSH_INTERVAL_MS = 10_000;
export const POSTHOG_MAX_BATCH_SIZE = 20;
export const POSTHOG_MAX_QUEUE_SIZE = 500;

export type PosthogBatcherDeps = PosthogDeps & {
  /** Flush this long after the first queued event. Default 10s. */
  flushIntervalMs?: number;
  /** Flush immediately once this many events are queued; also the /batch/ chunk size. Default 20. */
  maxBatchSize?: number;
  /** Hard queue cap; oldest events are dropped beyond it. Default 500. */
  maxQueueSize?: number;
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
};

export type PosthogBatcher = {
  /** Queue one event. False when dropped (unknown event, opted out, unconfigured, disposed). */
  capture: (event: unknown, properties?: unknown) => boolean;
  /** Send everything queued now (call on quit). True when nothing remains unsent. */
  flush: () => Promise<boolean>;
  /** Stop accepting events, cancel the timer, and flush what is queued. */
  dispose: () => Promise<boolean>;
  /** Events currently queued (diagnostics/tests). */
  size: () => number;
  /** Drop queued + persisted events immediately (opt-out). */
  purge: () => void;
  /** Standard $feature_flag_called after evaluating a flag. */
  captureFeatureFlagCalled: (key: unknown, value: unknown) => boolean;
};

type QueuedEvent = {
  event: string;
  distinctId: string;
  properties: Record<string, unknown>;
  timestamp: string;
};

const QUEUE_FILE = "posthog-queue.json";
const QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
/** PostHog sessions rotate after 30 min of inactivity (SDK default). */
export const POSTHOG_SESSION_TIMEOUT_MS = 30 * 60_000;

function queuePath(telemetryDir: string): string {
  return path.join(telemetryDir, QUEUE_FILE);
}

/** Delete any persisted queue (opt-out purge). Never throws. */
export function purgePosthogQueue(telemetryDir: string): void {
  try {
    fs.rmSync(queuePath(telemetryDir), { force: true });
  } catch {
    /* best-effort */
  }
}

function loadPersistedQueue(telemetryDir: string, maxQueueSize: number): QueuedEvent[] {
  try {
    const raw = fs.readFileSync(queuePath(telemetryDir), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - QUEUE_MAX_AGE_MS;
    return parsed
      .filter(
        (e): e is QueuedEvent =>
          e !== null &&
          typeof e === "object" &&
          typeof (e as QueuedEvent).event === "string" &&
          typeof (e as QueuedEvent).distinctId === "string" &&
          typeof (e as QueuedEvent).timestamp === "string" &&
          Date.parse((e as QueuedEvent).timestamp) > cutoff &&
          (e as QueuedEvent).properties !== null &&
          typeof (e as QueuedEvent).properties === "object",
      )
      .slice(-maxQueueSize);
  } catch {
    return [];
  }
}

function persistQueue(telemetryDir: string, queue: QueuedEvent[]): void {
  try {
    if (queue.length === 0) {
      purgePosthogQueue(telemetryDir);
      return;
    }
    fs.mkdirSync(telemetryDir, { recursive: true });
    const tmp = `${queuePath(telemetryDir)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(queue), { mode: 0o600 });
    fs.renameSync(tmp, queuePath(telemetryDir));
  } catch {
    /* persistence is best-effort; in-memory queue still flushes */
  }
}

function positiveInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback;
}

/**
 * Batching capture queue: flushes to PostHog /batch/ every ~10s or at 20
 * queued events, whichever comes first. Consent is checked at capture time
 * (opted-out events are never held) and again at flush time (opting out
 * drops the queue). Retryable failures (network, 429, 5xx) requeue for the
 * next flush; other 4xx batches are dropped as poison. Never throws.
 */
export function createPosthogBatcher(deps: PosthogBatcherDeps): PosthogBatcher {
  const flushIntervalMs = positiveInt(deps.flushIntervalMs, POSTHOG_FLUSH_INTERVAL_MS);
  const maxBatchSize = positiveInt(deps.maxBatchSize, POSTHOG_MAX_BATCH_SIZE);
  const maxQueueSize = positiveInt(deps.maxQueueSize, POSTHOG_MAX_QUEUE_SIZE);
  const now = deps.now ?? Date.now;
  const setTimeoutFn =
    deps.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutFn =
    deps.clearTimeoutFn ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let queue: QueuedEvent[] = [];
  let currentSessionId = deps.sessionId ?? posthogSessionId();
  let lastCaptureAt: number | null = null;
  // Offline/crash durability (SDK-standard): reload unsent events, but
  // only while consent is still on — otherwise purge the file.
  if (activeGate(deps)) {
    queue = loadPersistedQueue(deps.telemetryDir, maxQueueSize);
  } else {
    purgePosthogQueue(deps.telemetryDir);
  }
  let timer: unknown = null;
  let inFlight: Promise<boolean> | null = null;
  let disposed = false;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeoutFn(timer);
      timer = null;
    }
  }

  function schedule(): void {
    if (disposed || timer !== null || queue.length === 0) return;
    timer = setTimeoutFn(() => {
      timer = null;
      void flush();
    }, flushIntervalMs);
    (timer as { unref?: () => void } | null)?.unref?.();
  }

  function trimQueue(): void {
    while (queue.length > maxQueueSize) queue.shift(); // drop oldest
  }

  function persist(): void {
    persistQueue(deps.telemetryDir, queue);
  }

  async function drain(): Promise<boolean> {
    let ok = true;
    try {
      while (queue.length > 0) {
        const gate = activeGate(deps);
        if (!gate) {
          queue = []; // opted out / unconfigured since capture: drop, don't hold
          persist();
          return false;
        }
        const chunk = queue.splice(0, maxBatchSize);
        let response: Response;
        try {
          const fetchFn = deps.fetchFn ?? fetch;
          response = await fetchFn(`${gate.config.host}/batch/`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              api_key: gate.config.apiKey,
              sent_at: new Date(now()).toISOString(),
              batch: chunk.map((entry) => ({
                event: entry.event,
                distinct_id: entry.distinctId,
                properties: entry.properties,
                timestamp: entry.timestamp,
              })),
            }),
          });
        } catch {
          queue = [...chunk, ...queue];
          trimQueue();
          persist();
          return false;
        }
        if (response.ok) continue;
        ok = false;
        const status = response.status;
        if (status === 429 || status >= 500) {
          queue = [...chunk, ...queue];
          trimQueue();
          persist();
          break; // retry on next timer/capture/flush, not in a hot loop
        }
        // Other 4xx: this batch will never be accepted; drop it, try the rest.
      }
      persist();
      return ok;
    } catch {
      return false;
    } finally {
      inFlight = null;
      schedule(); // leftovers (retryable failure, late captures) get a timer
    }
  }

  function flush(): Promise<boolean> {
    if (inFlight) return inFlight;
    clearTimer();
    if (queue.length === 0) return Promise.resolve(true);
    inFlight = drain();
    return inFlight;
  }

  schedule(); // flush anything reloaded from disk
  return {
    purge(): void {
      queue = [];
      persist();
    },
    captureFeatureFlagCalled(key: unknown, value: unknown): boolean {
      try {
        if (disposed || typeof key !== "string" || !ENUM_VALUE.test(key)) return false;
        const gate = activeGate(deps);
        if (!gate) return false;
        const response =
          typeof value === "boolean" || (typeof value === "string" && ENUM_VALUE.test(value))
            ? value
            : null;
        queue.push({
          event: "$feature_flag_called",
          distinctId: gate.installId,
          properties: {
            $feature_flag: key,
            $feature_flag_response: response,
            ...superProperties(deps, gate.installId, currentSessionId),
          },
          timestamp: new Date(now()).toISOString(),
        });
        trimQueue();
        persist();
        schedule();
        return true;
      } catch {
        return false;
      }
    },
    capture(event: unknown, properties?: unknown): boolean {
      try {
        if (disposed) return false;
        const sanitized = sanitizeAnalyticsEvent(event, properties);
        if (!sanitized) return false;
        const gate = activeGate(deps);
        if (!gate) return false;
        const nowMs = now();
        const timestamp = new Date(nowMs).toISOString();
        // Session rotation: 30 min gap = new $session_id + session_started,
        // matching SDK session aggregation for a long-lived desktop app.
        const rotated =
          !deps.sessionId &&
          lastCaptureAt !== null &&
          nowMs - lastCaptureAt > POSTHOG_SESSION_TIMEOUT_MS;
        if (rotated) currentSessionId = uuidV7(nowMs);
        lastCaptureAt = nowMs;
        const entries: { event: string; properties: Record<string, unknown> }[] = [
          ...(rotated ? [{ event: "session_started", properties: {} }] : []),
          { event: sanitized.event as string, properties: sanitized.properties },
          ...companionEvents(sanitized, {
            appVersion: deps.appVersion,
            osVersion: deps.osVersion,
            environment: deps.environment,
            timestamp,
          }),
        ];
        for (const entry of entries) {
          queue.push({
            event: entry.event,
            distinctId: gate.installId,
            properties: {
              ...entry.properties,
              ...superProperties(deps, gate.installId, currentSessionId),
            },
            timestamp,
          });
        }
        trimQueue();
        persist();
        if (queue.length >= maxBatchSize) void flush();
        else schedule();
        return true;
      } catch {
        return false;
      }
    },
    flush,
    dispose(): Promise<boolean> {
      disposed = true;
      clearTimer();
      return flush();
    },
    size: () => queue.length,
  };
}

export type PosthogFeatureFlags = {
  flags: Record<string, boolean | string>;
  payloads: Record<string, unknown>;
};

let flagCache: { key: string; at: number; value: PosthogFeatureFlags } | null = null;
const FLAG_CACHE_MS = 5 * 60_000;

/**
 * Feature-flag evaluation via the standard /flags/?v=2 endpoint (what
 * posthog-node calls), consent-gated, cached 5 min. Person properties are
 * the same non-identifying enums as super properties, so flag targeting
 * can use environment/app_version/os. Returns empty when opted out,
 * unconfigured, or on any failure — callers must default safely.
 * Pair evaluations with batcher.captureFeatureFlagCalled for exposure
 * logging / experiment analysis. Surveys are NOT wired: they require
 * posthog-js in the renderer, whose DOM access is unsafe in a mail app
 * (see replay decision in the audit report).
 */
export async function fetchPosthogFeatureFlags(
  deps: PosthogDeps,
): Promise<PosthogFeatureFlags> {
  const empty: PosthogFeatureFlags = { flags: {}, payloads: {} };
  try {
    const gate = activeGate(deps);
    if (!gate) return empty;
    const cacheKey = `${gate.config.host}:${gate.installId}`;
    if (flagCache && flagCache.key === cacheKey && Date.now() - flagCache.at < FLAG_CACHE_MS) {
      return flagCache.value;
    }
    const fetchFn = deps.fetchFn ?? fetch;
    const response = await fetchFn(`${gate.config.host}/flags/?v=2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: gate.config.apiKey,
        distinct_id: gate.installId,
        person_properties: {
          environment: deps.environment,
          app_version: deps.appVersion,
          os: "macOS",
          os_version: deps.osVersion,
          platform: "macos",
        },
        groups: {},
      }),
    });
    if (!response.ok) return empty;
    const body = (await response.json()) as {
      featureFlags?: Record<string, boolean | string>;
      featureFlagPayloads?: Record<string, unknown>;
    };
    const value: PosthogFeatureFlags = {
      flags: body.featureFlags ?? {},
      payloads: body.featureFlagPayloads ?? {},
    };
    flagCache = { key: cacheKey, at: Date.now(), value };
    return value;
  } catch {
    return empty;
  }
}
