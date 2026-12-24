/**
 * Privacy-first PostHog RUM for the Electron renderer.
 * posthog-js loads only after first paint, and only when the user opted in.
 * Mail content, addresses, and raw URLs never leave this module.
 */

export const POSTHOG_DEFAULT_HOST = "https://us.i.posthog.com";
export const POSTHOG_DEFAULT_KEY = "phc_nfaGiYo5SofrCxHSAW7GzCDFESBn2RLiPccBmDziSW3C";
export const POSTHOG_OPT_OUT_KEY = "z8l_posthog_opt_out";
export const POSTHOG_ENABLED_KEY = "z8l.posthogEnabled";
export const POSTHOG_DISTINCT_ID_KEY = "z8l_posthog_distinct_id";
export const POSTHOG_REPLAY_ROLL_KEY = "z8l_posthog_replay_roll";
export const SESSION_REPLAY_SAMPLE_RATE = 0.1;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const DISALLOWED_KEYS = new Set([
  "body",
  "html",
  "text",
  "subject",
  "snippet",
  "from",
  "to",
  "cc",
  "bcc",
  "email",
  "address",
  "token",
  "authorization",
]);
const URL_KEYS = new Set([
  "$current_url",
  "$pathname",
  "$referrer",
  "$initial_current_url",
  "$initial_pathname",
  "$initial_referrer",
  "url",
  "href",
]);
const SCREEN_NAMES = new Set([
  "inbox",
  "thread",
  "composer",
  "settings",
  "search",
  "spaces",
  "contact",
  "archive",
  "sent",
  "trash",
  "spam",
  "snoozed",
  "drafts",
  "waiting",
]);

export type PosthogEnv = {
  VITE_POSTHOG_HOST?: string;
  VITE_POSTHOG_KEY?: string;
};

export type CaptureLike = {
  event?: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
};

export type PosthogClient = {
  init: (key: string, options: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => void;
  identify?: (id: string, properties?: Record<string, unknown>) => void;
  captureException?: (error: unknown, properties?: Record<string, unknown>) => void;
  opt_in_capturing: () => void;
  opt_out_capturing: () => void;
  startSessionRecording: () => void;
  stopSessionRecording: () => void;
  register?: (props: Record<string, unknown>) => void;
};

export type PosthogRuntimeDeps = {
  load?: () => Promise<PosthogClient>;
  random?: () => number;
  now?: () => number;
  appVersion?: string;
  env?: PosthogEnv;
  storage?: StorageLike;
  session?: StorageLike;
};

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

type QueuedEvent =
  | { kind: "capture"; event: string; properties?: Record<string, unknown> }
  | { kind: "exception"; error: unknown; properties?: Record<string, unknown> };

function localStore(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function sessionStore(): StorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function usable(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function resolvePosthogConfig(env: PosthogEnv = {}): { host: string; key: string } {
  return {
    host: usable(env.VITE_POSTHOG_HOST) ?? POSTHOG_DEFAULT_HOST,
    key: usable(env.VITE_POSTHOG_KEY) ?? POSTHOG_DEFAULT_KEY,
  };
}

export function redactEmails(input: string): string {
  return input.replace(EMAIL_RE, "[redacted-email]");
}

export function sanitizeAnalyticsUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "inbox";
  const lower = value.toLowerCase();
  if (SCREEN_NAMES.has(lower)) return lower;
  if (lower.includes("settings")) return "settings";
  if (lower.includes("composer") || lower.includes("compose")) return "composer";
  if (lower.includes("thread") || /[?&]thread=/.test(lower) || /\/thread\//.test(lower)) return "thread";
  if (lower.includes("search") || /[?&]q=/.test(lower)) return "search";
  if (lower.includes("spaces")) return "spaces";
  if (lower.includes("contact")) return "contact";
  for (const name of SCREEN_NAMES) {
    if (lower.includes(`/${name}`) || lower.includes(`#${name}`)) return name;
  }
  return "inbox";
}

function scrubString(value: string, key?: string): string {
  if (key && URL_KEYS.has(key)) return sanitizeAnalyticsUrl(value);
  return redactEmails(value);
}

export function scrubAnalyticsValue(value: unknown, key?: string): unknown {
  if (typeof value === "string") return scrubString(value, key);
  if (typeof value === "number" || typeof value === "boolean" || value == null) return value;
  if (Array.isArray(value)) return value.map((item) => scrubAnalyticsValue(item));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
      if (DISALLOWED_KEYS.has(childKey.toLowerCase())) continue;
      out[childKey] = scrubAnalyticsValue(child, childKey);
    }
    return out;
  }
  return undefined;
}

export function scrubCaptureEvent<T extends CaptureLike | null>(event: T): T {
  if (!event) return event;
  if (event.event === "$pageview" || event.event === "$pageleave" || event.event === "$autocapture") {
    return null as T;
  }
  const next: CaptureLike = { ...event };
  if (event.properties) next.properties = scrubAnalyticsValue(event.properties) as Record<string, unknown>;
  if (event.$set) next.$set = scrubAnalyticsValue(event.$set) as Record<string, unknown>;
  if (event.$set_once) next.$set_once = scrubAnalyticsValue(event.$set_once) as Record<string, unknown>;
  return next as T;
}

export function shouldSampleSessionReplay(roll: number): boolean {
  return roll >= 0 && roll < SESSION_REPLAY_SAMPLE_RATE;
}

export function readPosthogOptOut(storage: StorageLike | null = localStore()): boolean {
  if (!storage) return true;
  const opt = storage.getItem(POSTHOG_OPT_OUT_KEY);
  if (opt === "true" || opt === "1") return true;
  if (opt === "false" || opt === "0") return false;
  const enabled = storage.getItem(POSTHOG_ENABLED_KEY);
  if (enabled === "false" || enabled === "0" || enabled === "\"false\"") return true;
  if (enabled === "true" || enabled === "1" || enabled === "\"true\"") return false;
  return true;
}

export function writePosthogOptOut(optedOut: boolean, storage: StorageLike | null = localStore()): void {
  if (!storage) return;
  storage.setItem(POSTHOG_OPT_OUT_KEY, optedOut ? "true" : "false");
  storage.setItem(POSTHOG_ENABLED_KEY, optedOut ? "0" : "1");
}

export function getOrCreateDistinctId(storage: StorageLike | null = localStore()): string {
  const existing = storage?.getItem(POSTHOG_DISTINCT_ID_KEY)?.trim() ?? "";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) {
    return existing;
  }
  const created = crypto.randomUUID();
  storage?.setItem(POSTHOG_DISTINCT_ID_KEY, created);
  return created;
}

function readReplayRoll(
  random: () => number,
  session: StorageLike | null,
): number {
  const stored = session?.getItem(POSTHOG_REPLAY_ROLL_KEY);
  if (stored != null && stored !== "") {
    const parsed = Number(stored);
    if (Number.isFinite(parsed)) return parsed;
  }
  const roll = random();
  session?.setItem(POSTHOG_REPLAY_ROLL_KEY, String(roll));
  return roll;
}

function readEnv(): PosthogEnv {
  try {
    const env = (import.meta as ImportMeta & { env?: PosthogEnv }).env;
    return env ?? {};
  } catch {
    return {};
  }
}

function readAppVersion(explicit?: string): string {
  if (explicit) return explicit;
  try {
    const env = (import.meta as ImportMeta & { env?: { VITE_Z8L_VERSION?: string } }).env;
    return usable(env?.VITE_Z8L_VERSION) ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function buildPosthogInitOptions(input: {
  host: string;
  distinctId: string;
  appVersion?: string;
}): Record<string, unknown> & { bootstrap: { distinctID: string }; persistence: string; autocapture: boolean } {
  const appVersion = input.appVersion ?? readAppVersion();
  return {
    api_host: input.host,
    persistence: "localStorage",
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    rageclick: false,
    disable_session_recording: true,
    capture_exceptions: true,
    capture_performance: true,
    person_profiles: "identified_only",
    disable_external_dependency_loading: true,
    bootstrap: { distinctID: input.distinctId },
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      blockClass: "ph-no-capture",
      maskTextClass: "ph-mask",
    },
    loaded: (client: PosthogClient) => {
      client.register?.({ platform: "mac", app_version: appVersion });
    },
    before_send: (event: CaptureLike | null) => {
      if (readPosthogOptOut()) return null;
      return scrubCaptureEvent(event);
    },
  };
}

function scrubError(error: unknown): unknown {
  if (error instanceof Error) {
    const copy = new Error(redactEmails(error.message));
    copy.name = error.name;
    copy.stack = error.stack ? redactEmails(error.stack) : error.stack;
    return copy;
  }
  if (typeof error === "string") return redactEmails(error);
  return scrubAnalyticsValue(error);
}

async function defaultLoad(): Promise<PosthogClient> {
  const mod = await import("posthog-js");
  // Bundle the recorder, exception hooks, and web vitals locally. The SDK would
  // otherwise fetch those scripts from the CDN, which this app's CSP blocks.
  await Promise.all([
    import("posthog-js/dist/lazy-recorder.js"),
    import("posthog-js/dist/exception-autocapture.js"),
    import("posthog-js/dist/web-vitals-with-attribution.js"),
  ]);
  return mod.default as unknown as PosthogClient;
}

export function createPosthogRuntime(deps: PosthogRuntimeDeps = {}) {
  const load = deps.load ?? defaultLoad;
  const random = deps.random ?? Math.random;
  const now = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const storage = deps.storage ?? localStore();
  const session = deps.session ?? sessionStore();
  const appVersion = readAppVersion(deps.appVersion);
  const env = deps.env ?? readEnv();

  let client: PosthogClient | null = null;
  let initPromise: Promise<boolean> | null = null;
  let replayActive = false;
  const queue: QueuedEvent[] = [];

  const tags = (properties?: Record<string, unknown>) =>
    scrubAnalyticsValue({
      ...(properties ?? {}),
      platform: "mac",
      app_version: appVersion,
    }) as Record<string, unknown>;

  const startReplay = () => {
    if (!client || replayActive || readPosthogOptOut(storage)) return;
    client.startSessionRecording();
    replayActive = true;
  };

  const maybeSampleReplay = () => {
    if (shouldSampleSessionReplay(readReplayRoll(random, session))) startReplay();
  };

  const sendCapture = (event: string, properties?: Record<string, unknown>) => {
    if (!client || readPosthogOptOut(storage)) return;
    client.capture(event, tags(properties));
  };

  const sendException = (error: unknown, properties?: Record<string, unknown>) => {
    if (!client || readPosthogOptOut(storage)) return;
    startReplay();
    const scrubbed = scrubError(error);
    if (client.captureException) client.captureException(scrubbed, tags(properties));
    else client.capture("$exception", tags({ ...properties, $exception_message: scrubbed instanceof Error ? scrubbed.message : String(scrubbed) }));
  };

  const flush = () => {
    const pending = queue.splice(0, queue.length);
    for (const item of pending) {
      if (item.kind === "capture") sendCapture(item.event, item.properties);
      else sendException(item.error, item.properties);
    }
  };

  const init = async (): Promise<boolean> => {
    if (readPosthogOptOut(storage)) return false;
    if (client) return true;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        const loaded = await load();
        if (readPosthogOptOut(storage)) return false;
        const config = resolvePosthogConfig(env);
        const distinctId = getOrCreateDistinctId(storage);
        loaded.init(config.key, buildPosthogInitOptions({ host: config.host, distinctId, appVersion }));
        loaded.register?.({ platform: "mac", app_version: appVersion });
        client = loaded;
        maybeSampleReplay();
        flush();
        return true;
      } catch {
        initPromise = null;
        return false;
      }
    })();
    return initPromise;
  };

  const capture = (event: string, properties?: Record<string, unknown>) => {
    if (readPosthogOptOut(storage)) return;
    if (!client) {
      queue.push({ kind: "capture", event, properties });
      return;
    }
    sendCapture(event, properties);
  };

  const captureException = (error: unknown, properties?: Record<string, unknown>) => {
    if (readPosthogOptOut(storage)) return;
    if (!client) {
      queue.push({ kind: "exception", error, properties });
      void init();
      return;
    }
    sendException(error, properties);
  };

  const setCapturing = async (enabled: boolean) => {
    writePosthogOptOut(!enabled, storage);
    if (!enabled) {
      queue.length = 0;
      client?.opt_out_capturing();
      client?.stopSessionRecording();
      replayActive = false;
      return;
    }
    const started = await init();
    if (!started || !client) return;
    client.opt_in_capturing();
    maybeSampleReplay();
  };

  return {
    init,
    capture,
    captureException,
    setCapturing,
    captureAppOpened(coldStartMs = Math.round(now())) {
      capture("app_opened", { cold_start_ms: coldStartMs });
    },
    captureScreenViewed(screen: string) {
      capture("screen_viewed", { screen: sanitizeAnalyticsUrl(screen) });
    },
    captureThreadOpened(input: { duration_ms: number; source: string }) {
      capture("thread_opened", {
        duration_ms: Math.max(0, Math.round(input.duration_ms)),
        source: sanitizeAnalyticsUrl(input.source),
      });
    },
    captureMailSent() {
      capture("mail_sent");
    },
    captureMailArchived() {
      capture("mail_archived");
    },
    captureMailSnoozed() {
      capture("mail_snoozed");
    },
    captureSearchPerformed() {
      capture("search_performed");
    },
    captureDictationUsed(engine: string) {
      const clean = engine.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "unknown";
      capture("dictation_used", { engine: clean });
    },
    capturePluginUsed(plugin: string) {
      const clean = plugin.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!clean) return;
      capture("plugin_used", { plugin: clean });
    },
  };
}

const runtime = createPosthogRuntime();

export function initPosthog(): Promise<boolean> {
  return runtime.init();
}

export function captureAnalyticsEvent(event: string, properties?: Record<string, unknown>): void {
  runtime.capture(event, properties);
}

export function captureAnalyticsException(error: unknown, properties?: Record<string, unknown>): void {
  runtime.captureException(error, properties);
}

export function setPosthogCapturing(enabled: boolean): Promise<void> {
  return runtime.setCapturing(enabled);
}

export function captureAppOpened(coldStartMs?: number): void {
  runtime.captureAppOpened(coldStartMs);
}

export function captureScreenViewed(screen: string): void {
  runtime.captureScreenViewed(screen);
}

export function captureThreadOpened(input: { duration_ms: number; source: string }): void {
  runtime.captureThreadOpened(input);
}

export function captureMailSent(): void {
  runtime.captureMailSent();
}

export function captureMailArchived(): void {
  runtime.captureMailArchived();
}

export function captureMailSnoozed(): void {
  runtime.captureMailSnoozed();
}

export function captureSearchPerformed(): void {
  runtime.captureSearchPerformed();
}

export function captureDictationUsed(engine: string): void {
  runtime.captureDictationUsed(engine);
}

export function capturePluginUsed(plugin: string): void {
  runtime.capturePluginUsed(plugin);
}

export function schedulePosthogInit(): void {
  if (typeof window === "undefined") return;
  try {
    const preview = (import.meta as ImportMeta & { env?: { Z8L_UI_PREVIEW?: boolean | string } }).env?.Z8L_UI_PREVIEW;
    if (preview === true || preview === "1" || preview === "true") return;
  } catch {
    /* preview flag is optional */
  }
  const run = () => {
    const idle = window.requestIdleCallback ?? ((callback: IdleRequestCallback) => window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 } as IdleDeadline), 1));
    window.setTimeout(() => {
      idle(() => {
        void runtime.init().then((ok) => {
          if (!ok) return;
          const elapsed = typeof performance !== "undefined" ? performance.now() : 0;
          runtime.captureAppOpened(Math.round(elapsed));
        });
      });
    }, 0);
  };
  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });
}
