/**
 * Anonymous feature-usage events (PostHog, via the main process).
 *
 * Fire-and-forget: `track` never throws and never blocks. Main owns the
 * consent gate (usage-statistics opt-in), the anonymous install ID, and
 * the actual POST; without the opt-in every event here is inert.
 *
 * The event/prop allowlists below mirror main's `ANALYTICS_EVENTS` /
 * `ANALYTICS_PROP_KEYS` in electron/main.ts, which re-sanitizes everything
 * crossing IPC. Keep the two in sync: an event or prop key not listed
 * there is dropped in main, so it is dropped here too rather than
 * silently vanishing. Feature-level detail rides in `feature`/`result`/
 * `screen`/`setting` identifier values, e.g.
 * `track("feature_used", { feature: "todo", result: "added" })`.
 *
 * Privacy contract for callers: enum/count/boolean props only. Never pass
 * addresses, subjects, message content, search queries, label names/ids,
 * thread ids, or free text. String values must be short identifier-shaped
 * tokens (no spaces, no "@"), which subjects/queries/addresses cannot be.
 */

export type AnalyticsProps = Record<string, string | number | boolean | undefined>;

/** Renderer events main accepts over z8l:analytics-capture. */
const EVENTS = new Set([
  "feature_used",
  "screen_viewed",
  "settings_opened",
  "search_performed",
  "compose_started",
  "thread_opened",
  "shortcut_used",
]);

/** Property keys main accepts; everything else is dropped. */
const PROP_KEYS = new Set([
  "startup_ms",
  "duration_s",
  "duration_ms",
  "error_type",
  "plugin",
  "feature",
  "screen",
  "setting",
  "source",
  "shortcut",
  "count",
  "result",
  "result_count",
  "query_length",
  "version",
  "peer_count",
]);

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:+-]*$/;
const MAX_PROPS = 12;

type CleanProps = Record<string, string | number | boolean>;

function sanitize(props: AnalyticsProps | undefined): CleanProps {
  const clean: CleanProps = {};
  if (!props) return clean;
  for (const [key, value] of Object.entries(props)) {
    if (Object.keys(clean).length >= MAX_PROPS) break;
    if (value === undefined || !PROP_KEYS.has(key)) continue;
    if (typeof value === "string") {
      if (value.length >= 1 && value.length <= 64 && IDENTIFIER.test(value)) clean[key] = value;
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) clean[key] = value;
    } else if (typeof value === "boolean") clean[key] = value;
    // Objects/arrays/null are dropped: enums, counts, and booleans only.
  }
  return clean;
}

function send(event: string, props: CleanProps): void {
  try {
    if (typeof window === "undefined") return;
    const result = window.z8l?.analyticsCapture?.(event, props);
    if (result && typeof result.catch === "function") void result.catch(() => {});
  } catch {
    // Analytics must never break the app.
  }
}

/**
 * High-frequency events are coalesced leading+trailing over a 1s window:
 * the first event sends immediately, repeats inside the window collapse
 * into a single trailing event carrying the latest props. This keeps bulk
 * actions (label/todo/snooze over many threads), rapid mailbox switching,
 * slider drags, and search-as-you-type from flooding PostHog, while still
 * recording that the feature was used and where the user landed.
 * `feature_used` coalesces per feature (and per setting, for
 * setting_changed) so distinct features in quick succession are not
 * merged into one another.
 */
const COALESCED = new Set(["search_performed", "screen_viewed", "feature_used", "thread_opened", "shortcut_used"]);
const COALESCE_MS = 1000;

const lastSentAt = new Map<string, number>();
const pending = new Map<string, { event: string; props: CleanProps; timer: ReturnType<typeof setTimeout> }>();

function coalesceKey(event: string, props: CleanProps): string {
  if (event !== "feature_used") return event;
  return `${event}:${String(props.feature ?? "")}:${String(props.setting ?? "")}`;
}

/** Record an anonymous feature-usage event. See the privacy contract above. */
export function track(event: string, props?: AnalyticsProps): void {
  try {
    if (!EVENTS.has(event)) return;
    const clean = sanitize(props);
    if (!COALESCED.has(event)) {
      send(event, clean);
      return;
    }
    const key = coalesceKey(event, clean);
    const now = Date.now();
    const last = lastSentAt.get(key) ?? 0;
    if (now - last >= COALESCE_MS && !pending.has(key)) {
      lastSentAt.set(key, now);
      send(event, clean);
      return;
    }
    const existing = pending.get(key);
    if (existing) {
      existing.props = clean;
      return;
    }
    const timer = setTimeout(() => {
      const entry = pending.get(key);
      pending.delete(key);
      if (!entry) return;
      lastSentAt.set(key, Date.now());
      send(entry.event, entry.props);
    }, Math.max(0, COALESCE_MS - (now - last)));
    // Never keep a Node test process (or the app) alive for an event.
    (timer as { unref?: () => void }).unref?.();
    pending.set(key, { event, props: clean, timer });
  } catch {
    // Analytics must never break the app.
  }
}
