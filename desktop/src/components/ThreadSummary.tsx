import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { desktopAPI } from "../desktopApi";
import { track } from "../analytics";
import { useAppPrefs } from "../appPrefs";
import { appleIntelligenceOnThread } from "../appleIntelligencePrefs";
import { AppleIntelligenceIcon } from "./AppleIntelligenceIcon";
import museIcon from "../assets/muse.svg";
import { museReady, useIntegrations } from "../integrations";
import {
  MUSE_SUMMARY_CACHE_KEY,
  museSummaryPrompt,
  parseMuseSummaryCache,
  recordMuseSummary,
  waitForMuseDraft,
  type MuseThreadContext,
} from "../museComposerDraft";
import {
  SUMMARY_DISMISSALS_KEY,
  initialSummaryState,
  isSummaryDismissed,
  parseSummaryDismissals,
  recordSummaryDismissal,
  reduceSummary,
  summaryPeekVisible,
  type SummaryState,
} from "../threadSummary";

/**
 * Summary peek: a glassy strip peeking above the composer, same material
 * as the composer card. No button, no popover — a cached summary fades in
 * on thread open; an uncached one generates on open behind a skeleton
 * strip. Nothing-to-summarize, unavailable, and errors show no strip
 * (logged only). Hover lifts it out with refresh / dismiss; click pins it
 * lifted; dismiss hides it for this thread until a new message arrives.
 *
 * Default: Apple Intelligence on-device (electron/summaries.ts), never
 * leaves the Mac. Opt-in Muse summaries & replies (off by default):
 * the peek serves the local Muse summary cache instantly on open, and on
 * a miss/stale entry precomputes in the background — one muse-summary job
 * carrying cached thread context, polled every 500ms, partials streamed
 * into the strip, final text cached for the next open. New mail while the
 * thread is open re-triggers precompute the same way. Nothing is sent.
 */
export function useThreadSummary(
  conversationID: string,
  threadKey: string,
  noReply = false,
  museFast?: { gmailThreadID?: string; context: MuseThreadContext | null },
) {
  const { muse } = useIntegrations();
  const museMode = Boolean(
    !noReply && muse.summariesReplies && museReady(muse) && museFast?.gmailThreadID,
  );
  // Settings › Compose › On-device AI › Summaries, and never on a
  // no-reply thread (the peek would sit above a composer that cannot send).
  const appleSummariesEnabled = appleIntelligenceOnThread(
    useAppPrefs().appleIntelligence,
    "summaries",
    { noReply },
  );
  const summariesEnabled = museMode || appleSummariesEnabled;
  const lastMessageID = threadKey.includes(":") ? threadKey.slice(threadKey.indexOf(":") + 1) : "";
  const [state, dispatch] = useReducer(reduceSummary, initialSummaryState);
  // Results for a thread the reader already left must not land in this pane.
  const liveRef = useRef(conversationID);
  liveRef.current = conversationID;
  const seenRef = useRef<string | null>(null);
  const attemptedRef = useRef<string | null>(null);
  const museInFlightRef = useRef<string | null>(null);
  const contextRef = useRef<MuseThreadContext | null>(null);
  contextRef.current = museFast?.context ?? null;
  const gmailThreadID = museFast?.gmailThreadID;
  // Bodies hydrate after open; precompute waits for real message text so a
  // subject-only summary never gets cached against this thread state.
  const contextReady = Boolean(museFast?.context?.messages.length);

  const readDismissals = useCallback(
    () => parseSummaryDismissals(window.localStorage.getItem(SUMMARY_DISMISSALS_KEY)),
    [],
  );

  const readMuseCache = useCallback(
    () => parseMuseSummaryCache(window.localStorage.getItem(MUSE_SUMMARY_CACHE_KEY)),
    [],
  );

  // Reset per conversation, honoring a persisted dismissal for the
  // thread's current last message.
  useEffect(() => {
    if (seenRef.current === conversationID) return;
    seenRef.current = conversationID;
    attemptedRef.current = null;
    dispatch({
      type: "reset",
      dismissed: isSummaryDismissed(readDismissals(), conversationID, lastMessageID),
    });
    // lastMessageID at first sight of the thread is the dismissal key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationID, readDismissals]);

  // A new message after dismissal brings the strip back.
  const dismissedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!state.dismissed) {
      dismissedForRef.current = null;
      return;
    }
    if (dismissedForRef.current === null) {
      dismissedForRef.current = lastMessageID;
      return;
    }
    if (lastMessageID && lastMessageID !== dismissedForRef.current) {
      dismissedForRef.current = null;
      attemptedRef.current = null;
      dispatch({ type: "undismiss" });
    }
  }, [state.dismissed, lastMessageID]);

  const effectiveState: SummaryState =
    seenRef.current === conversationID ? state : initialSummaryState;

  const generateMuse = useCallback(async (force = false) => {
    if (!museMode || !gmailThreadID) return;
    const api = desktopAPI();
    if (!api?.musePost || !api.museResult) return;
    if (!force && museInFlightRef.current === threadKey) return;
    museInFlightRef.current = threadKey;
    dispatch({ type: "generate-start" });
    try {
      const context = contextRef.current;
      const posted = await api.musePost({
        jobsUrl: muse.jobsUrl,
        key: muse.key,
        kind: "muse-summary",
        threadId: gmailThreadID,
        prompt: museSummaryPrompt(context),
        ...(context ? { context } : {}),
      });
      if (!posted.ok || !posted.id) throw new Error(posted.error ?? "Could not reach Muse.");
      const text = await waitForMuseDraft(
        () => api.museResult!({ jobsUrl: muse.jobsUrl, key: muse.key, id: posted.id! }),
        {
          onPartial: (partial) => {
            if (liveRef.current === conversationID) dispatch({ type: "partial", text: partial });
          },
        },
      );
      const generatedAt = Date.now();
      try {
        window.localStorage.setItem(
          MUSE_SUMMARY_CACHE_KEY,
          JSON.stringify(recordMuseSummary(readMuseCache(), conversationID, {
            summary: text,
            generatedAt,
            lastMessageID,
          })),
        );
      } catch {
        // Cache is best-effort; the strip still shows the summary.
      }
      track("feature_used", { feature: "summary", result: "ok", source: force ? "refresh" : "auto" });
      if (liveRef.current !== conversationID) return;
      dispatch({
        type: "generate",
        outcome: { status: "ok", summary: text, generatedAt, cached: false },
      });
    } catch (error) {
      if (liveRef.current !== conversationID) return;
      console.warn("[z8l:summary] Muse summary failed; no peek strip", error);
      dispatch({
        type: "generate",
        outcome: {
          status: "error",
          message: error instanceof Error ? error.message : "Muse summary failed.",
        },
      });
    } finally {
      if (museInFlightRef.current === threadKey) museInFlightRef.current = null;
    }
  }, [conversationID, gmailThreadID, lastMessageID, muse.jobsUrl, muse.key, museMode, readMuseCache, threadKey]);

  const generate = useCallback(async (force = false) => {
    if (!summariesEnabled) return;
    if (museMode) {
      await generateMuse(force);
      return;
    }
    const api = desktopAPI();
    if (!api?.summary) {
      console.warn("[z8l:summary] bridge missing; no peek strip");
      dispatch({
        type: "generate",
        outcome: { status: "error", message: "Summary bridge missing." },
      });
      return;
    }
    dispatch({ type: "generate-start" });
    try {
      const outcome = await api.summary({ conversationID, force });
      // Status enum + whether the user forced a refresh; no thread id.
      track("feature_used", { feature: "summary", result: outcome.status, source: force ? "refresh" : "auto" });
      if (liveRef.current !== conversationID) return;
      if (outcome.status !== "ok") {
        console.warn(`[z8l:summary] ${outcome.status} for ${conversationID}; no peek strip`);
      }
      dispatch({ type: "generate", outcome });
    } catch (error) {
      if (liveRef.current !== conversationID) return;
      console.warn("[z8l:summary] generate failed; no peek strip", error);
      dispatch({
        type: "generate",
        outcome: {
          status: "error",
          message: error instanceof Error ? error.message : "Apple Intelligence failed.",
        },
      });
    }
  }, [conversationID, generateMuse, museMode, summariesEnabled]);

  // Probe the cache on open and when messages change; a miss generates
  // immediately (once per thread state), an empty probe shows nothing.
  // Muse mode: the local cache answers synchronously (instant peek, no
  // network); a stale entry shows at once while precompute refreshes it.
  useEffect(() => {
    if (!summariesEnabled || effectiveState.dismissed) return;
    if (museMode) {
      const entry = readMuseCache()[conversationID];
      if (entry) {
        dispatch({
          type: "probe",
          outcome: { status: "ok", summary: entry.summary, generatedAt: entry.generatedAt, cached: true },
        });
        if (entry.lastMessageID === lastMessageID) return;
      }
      if (contextReady && attemptedRef.current !== threadKey) {
        attemptedRef.current = threadKey;
        void generate();
      }
      return;
    }
    let cancelled = false;
    void (async () => {
      const api = desktopAPI();
      if (!api?.summary) return;
      try {
        const outcome = await api.summary({ conversationID, cachedOnly: true });
        if (cancelled || liveRef.current !== conversationID) return;
        dispatch({ type: "probe", outcome });
        if (outcome.status === "miss" && attemptedRef.current !== threadKey) {
          attemptedRef.current = threadKey;
          void generate();
        }
      } catch {
        // A failed probe is invisible; no strip.
      }
    })();
    return () => {
      cancelled = true;
    };
    // effectiveState.dismissed re-runs this when undismissed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationID, threadKey, generate, effectiveState.dismissed, summariesEnabled, museMode, lastMessageID, readMuseCache, contextReady]);

  const dismiss = useCallback(() => {
    const next = recordSummaryDismissal(readDismissals(), conversationID, lastMessageID);
    try {
      window.localStorage.setItem(SUMMARY_DISMISSALS_KEY, JSON.stringify(next));
    } catch {
      // Dismissal still applies for this viewing.
    }
    dispatch({ type: "dismiss" });
  }, [conversationID, lastMessageID, readDismissals]);

  // Refresh must regenerate, not re-serve the cache: force bypasses the
  // matching cache row, so the model actually reruns and the loading
  // state is visible while it does.
  const refresh = useCallback(() => {
    attemptedRef.current = threadKey;
    void generate(true);
  }, [generate, threadKey]);

  return {
    enabled: summariesEnabled,
    museMode,
    state: effectiveState,
    refresh,
    dismiss,
    pin: useCallback(() => dispatch({ type: "pin" }), []),
    unpin: useCallback(() => dispatch({ type: "unpin" }), []),
  };
}

export type ThreadSummary = ReturnType<typeof useThreadSummary>;

/** First-load strip waits this long so empty threads never flash it. */
const LOADING_PEEK_DELAY_MS = 350;

export function SummaryPeek({ summary }: { summary: ThreadSummary }) {
  const { state } = summary;
  const { view, pinned } = state;
  const [loadingShown, setLoadingShown] = useState(false);
  // Rendered line count (1 or 2): drives data-lines, which Thread reads
  // for scroll clearance. Skeleton counts as one line.
  const [lines, setLines] = useState(1);
  const stripRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  // Last strip height observed by ResizeObserver — the height before a
  // content change, used to animate to the new height. Tracking it
  // continuously means hover lift (padding change) is already included,
  // so a refresh completing while lifted only animates the line delta.
  const lastHeightRef = useRef<number | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);

  // Loading strip (skeleton) only if generation is actually slow;
  // a refresh with a previous summary keeps the strip up immediately.
  useEffect(() => {
    if (view.phase !== "loading" || view.previous) {
      setLoadingShown(view.phase === "loading");
      return;
    }
    setLoadingShown(false);
    const timer = window.setTimeout(() => setLoadingShown(true), LOADING_PEEK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [view]);

  // Esc tucks a pinned strip back.
  useEffect(() => {
    if (!pinned) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      summary.unpin();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pinned, summary]);

  const visible =
    summary.enabled &&
    summaryPeekVisible(state) &&
    !(view.phase === "loading" && !loadingShown) &&
    (view.phase === "ready" || view.phase === "loading");
  const loading = view.phase === "loading";
  const previous = loading ? view.previous : null;
  const text = loading ? (previous?.summary ?? "") : view.phase === "ready" ? view.content.summary : "";
  // A refresh latches the strip lifted (is-refreshing) until the new
  // summary lands: the click came from the hover-only refresh button, and
  // if hover geometry shifts under that cursor the strip oscillates
  // between lifted and tucked. First-load skeleton does not latch.
  const refreshingNow = loading && previous !== null;

  // Measure the rendered line count; re-measure on rewrap (pane resize).
  // Text height is natural (no forced two-line min-height), so height /
  // line-height is the line count. Runs before paint on content change,
  // so data-lines is correct on the first frame Thread observes.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!visible || !el) {
      setLines(1);
      return;
    }
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18.2;
      const count = Math.round(el.getBoundingClientRect().height / lineHeight);
      setLines(Math.min(2, Math.max(1, count)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, text]);

  // Track strip height continuously (hover lift included).
  useEffect(() => {
    const el = stripRef.current;
    if (!visible || !el) {
      lastHeightRef.current = null;
      return;
    }
    const observer = new ResizeObserver(() => {
      lastHeightRef.current = el.offsetHeight;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      lastHeightRef.current = null;
    };
  }, [visible]);

  // Animate height when content changes line count (skeleton → summary,
  // refresh landing). Height is auto, so animate the strip itself with
  // WAAPI from the last observed height; bottom stays tucked behind the
  // composer and the top edge glides. Mount has no previous height —
  // the entrance animation covers it.
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!visible || !el) return;
    const from = lastHeightRef.current;
    heightAnimRef.current?.cancel();
    heightAnimRef.current = null;
    // Target is the settled height: if a refresh lands unhovered, the
    // lift latch releases and padding-bottom transitions 10px → 32px
    // under the animation, so include that delta or the strip snaps
    // taller when the WAAPI height expires.
    const lifted =
      pinned || el.matches(":hover") || el.matches(":focus-visible") || refreshingNow;
    const currentPadding = parseFloat(getComputedStyle(el).paddingBottom) || 32;
    const to = el.offsetHeight - currentPadding + (lifted ? 10 : 32);
    if (from === null || from === to) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.style.overflow = "hidden";
    const anim = el.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 240,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
    heightAnimRef.current = anim;
    const clear = () => {
      el.style.overflow = "";
      if (heightAnimRef.current === anim) heightAnimRef.current = null;
    };
    anim.onfinish = clear;
    anim.oncancel = clear;
  }, [visible, text, loading]);

  if (!visible) return null;

  const stale = view.phase === "ready" && view.stale;
  const refreshing = refreshingNow;

  return (
    <div
      ref={stripRef}
      className={
        "summary-peek" + (pinned ? " is-pinned" : "") + (refreshing ? " is-refreshing" : "")
      }
      role="region"
      aria-label="Thread summary"
      data-thread-summary=""
      data-lines={lines}
      tabIndex={0}
      title={stale ? "New mail since this summary" : undefined}
      onClick={() => (pinned ? summary.unpin() : summary.pin())}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (pinned) summary.unpin();
          else summary.pin();
        }
      }}
    >
      {summary.museMode ? (
        <img
          src={museIcon}
          alt=""
          width={14}
          height={14}
          draggable={false}
          className={loading ? "summary-peek-mark is-loading" : "summary-peek-mark"}
        />
      ) : (
        <AppleIntelligenceIcon
          size={14}
          className={loading ? "summary-peek-mark is-loading" : "summary-peek-mark"}
        />
      )}
      {loading && !previous ? (
        <>
          <span className="sr-only" role="status">
            Summarizing this thread…
          </span>
          <span className="summary-peek-skeleton" aria-hidden>
            <span className="summary-peek-skeleton-line" />
          </span>
        </>
      ) : (
        <p
          ref={textRef}
          className={loading ? "summary-peek-text is-refreshing" : "summary-peek-text"}
        >
          {text}
        </p>
      )}
      <span className="summary-peek-tag">{summary.museMode ? "Muse" : "on-device"}</span>
      <span className="summary-peek-actions">
        <button
          type="button"
          className={loading ? "summary-icon-btn is-spinning" : "summary-icon-btn"}
          title="Refresh summary"
          aria-label="Refresh summary"
          onClick={(event) => {
            event.stopPropagation();
            summary.refresh();
          }}
        >
          <RefreshCw size={13} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className="summary-icon-btn"
          title="Dismiss summary"
          aria-label="Dismiss summary"
          onClick={(event) => {
            event.stopPropagation();
            summary.dismiss();
          }}
        >
          <X size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </span>
    </div>
  );
}
