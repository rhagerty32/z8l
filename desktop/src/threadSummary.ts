import type { SummaryOutcome } from "./desktopApi";

/**
 * View state for the Apple Intelligence summary peek: a glassy strip
 * peeking above the composer (see ThreadSummary.tsx). The backend
 * (electron/summaries.ts) owns generation and the SQLite cache; this
 * module only decides what the strip shows for each typed outcome.
 *
 * No button, no popover: a cached summary blurs in on thread open, an
 * uncached one generates on open and blurs in when ready. Threads with
 * nothing to summarize, a Mac without the model, and errors show no
 * strip at all (the hook logs them).
 */

export type SummaryContent = {
  summary: string;
  generatedAt: number;
  cached: boolean;
};

export type SummaryView =
  | { phase: "idle" }
  | { phase: "loading"; previous: SummaryContent | null }
  | { phase: "ready"; content: SummaryContent; stale: boolean }
  /** Nothing to show: empty thread, model unavailable, or an error. */
  | { phase: "hidden"; kind: "unavailable" | "empty" | "error"; text: string };

export type SummaryState = {
  view: SummaryView;
  /** Clicked strip stays lifted out; click again or Esc tucks it back. */
  pinned: boolean;
  /** Dismissed for this thread until a new message arrives. */
  dismissed: boolean;
};

export const initialSummaryState: SummaryState = {
  view: { phase: "idle" },
  pinned: false,
  dismissed: false,
};

export type SummaryEvent =
  /** The pane switched conversations; nothing from the last thread carries over. */
  | { type: "reset"; dismissed: boolean }
  /** cachedOnly lookup when the thread opens or its messages change. */
  | { type: "probe"; outcome: SummaryOutcome }
  | { type: "generate-start" }
  /** Cumulative streamed chunk from a Muse summary job; shows as it grows. */
  | { type: "partial"; text: string }
  | { type: "generate"; outcome: SummaryOutcome }
  | { type: "pin" }
  | { type: "unpin" }
  | { type: "dismiss" }
  /** A new message arrived after dismissal; the strip may return. */
  | { type: "undismiss" };

function contentOf(outcome: Extract<SummaryOutcome, { status: "ok" }>): SummaryContent {
  return {
    summary: outcome.summary,
    generatedAt: outcome.generatedAt,
    cached: outcome.cached,
  };
}

export function reduceSummary(state: SummaryState, event: SummaryEvent): SummaryState {
  switch (event.type) {
    case "reset":
      return { ...initialSummaryState, dismissed: event.dismissed };
    case "pin":
      return { ...state, pinned: true };
    case "unpin":
      return { ...state, pinned: false };
    case "dismiss":
      return { ...state, dismissed: true, pinned: false };
    case "undismiss":
      return { ...state, dismissed: false };
    case "probe": {
      const { outcome } = event;
      if (outcome.status === "ok") {
        return {
          ...state,
          view: { phase: "ready", content: contentOf(outcome), stale: false },
        };
      }
      if (outcome.status === "miss" && state.view.phase === "ready") {
        // New mail landed under a summary; the cached row no longer matches
        // the thread. Keep reading the old one, flag it stale; the hook
        // regenerates in the background.
        return { ...state, view: { ...state.view, stale: true } };
      }
      if (outcome.status === "empty") {
        // Nothing summarizable (bodies culled, draft-only): no strip, and
        // generating would only say the same.
        return {
          ...state,
          view: { phase: "hidden", kind: "empty", text: "Nothing in this thread to summarize yet." },
        };
      }
      // miss: stay idle; the hook generates on open.
      return state;
    }
    case "generate-start": {
      const previous = state.view.phase === "ready" ? state.view.content : null;
      return { ...state, view: { phase: "loading", previous } };
    }
    case "partial": {
      const text = event.text.trim();
      if (!text || state.dismissed) return state;
      return {
        ...state,
        view: {
          phase: "ready",
          content: { summary: text, generatedAt: Date.now(), cached: false },
          stale: false,
        },
      };
    }
    case "generate": {
      const { outcome } = event;
      switch (outcome.status) {
        case "ok":
          return {
            ...state,
            view: { phase: "ready", content: contentOf(outcome), stale: false },
          };
        case "unavailable":
          return {
            ...state,
            pinned: false,
            view: { phase: "hidden", kind: "unavailable", text: outcome.help },
          };
        case "empty":
          return {
            ...state,
            pinned: false,
            view: { phase: "hidden", kind: "empty", text: "Nothing in this thread to summarize yet." },
          };
        case "error":
          return {
            ...state,
            pinned: false,
            view: { phase: "hidden", kind: "error", text: outcome.message },
          };
        case "miss":
          // Generate never returns miss; treat as a plain failure.
          return {
            ...state,
            pinned: false,
            view: {
              phase: "hidden",
              kind: "error",
              text: "Apple Intelligence could not summarize this thread.",
            },
          };
      }
    }
  }
}

/** Whether the peek strip renders at all (loading delay lives in the component). */
export function summaryPeekVisible(state: SummaryState): boolean {
  if (state.dismissed) return false;
  return state.view.phase === "ready" || state.view.phase === "loading";
}

/**
 * Scroll clearance reserved above the composer for the peek strip. The
 * strip's height fits its content: padding-top 10px + lines × 18.2px
 * (13px × 1.4) + padding-bottom 32px, minus the 24px tucked behind the
 * composer card, plus a 64px gap to the last message — 100px for one
 * line, 118px for two. The line count comes from the rendered strip
 * (data-lines), so clearance changes only when a summary loads or
 * rewraps, never on hover/pin lift. Before the strip mounts (probe /
 * loading delay) the one-line value is reserved: the prompt targets a
 * single sentence, and the skeleton strip is one line tall, so the
 * common case never shifts; a two-line summary grows clearance with the
 * strip at load. Off/dismissed reserves nothing.
 *
 * The 64px gap keeps the last line above the strip when the composer
 * rests at one line.
 */
export function summaryPeekCover(enabled: boolean, dismissed: boolean, lines: number): number {
  if (!enabled || dismissed) return 0;
  return lines >= 2 ? 118 : 100;
}

/**
 * Dismissals persist per conversation, keyed to the last message seen:
 * the strip stays gone until a newer message arrives. Stored as a plain
 * conversationID → lastMessageID record in localStorage, capped.
 */
export type SummaryDismissals = Record<string, string>;

export const SUMMARY_DISMISSALS_KEY = "z8l.summaryDismissed";
const SUMMARY_DISMISSALS_CAP = 200;

export function isSummaryDismissed(
  dismissals: SummaryDismissals,
  conversationID: string,
  lastMessageID: string,
): boolean {
  return Boolean(lastMessageID) && dismissals[conversationID] === lastMessageID;
}

export function recordSummaryDismissal(
  dismissals: SummaryDismissals,
  conversationID: string,
  lastMessageID: string,
): SummaryDismissals {
  const next = { ...dismissals, [conversationID]: lastMessageID };
  const keys = Object.keys(next);
  if (keys.length > SUMMARY_DISMISSALS_CAP) {
    for (const key of keys.slice(0, keys.length - SUMMARY_DISMISSALS_CAP)) delete next[key];
  }
  return next;
}

export function parseSummaryDismissals(raw: string | null): SummaryDismissals {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SummaryDismissals = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}
