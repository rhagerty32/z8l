import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  dismissActionToast,
  pushActionToast,
  toastCopy,
  useActionToasts,
  useToastAnnouncement,
  pauseActionToasts,
  resumeActionToasts,
  type ActionToast,
} from "../actionToast";
import { Icon } from "../icons";
import { getBinding, shortcutKeyParts, useShortcutBindings } from "../shortcuts";
import { actions } from "../store";
import { getAppPrefs, useAppPrefs } from "../appPrefs";
import { isUiPreviewEnv } from "../uiPreview";
import { Keycaps } from "./ShortcutHint";
import {
  TOAST_ACCOUNT_SELECTOR,
  TOAST_HEADER_SELECTOR,
  TOAST_LEAVE_MS,
  TOAST_LIST_SELECTOR,
  TOAST_FLOATING_SEND_SELECTOR,
  TOAST_FOOTER_BAR_SELECTOR,
  TOAST_SIDEBAR_SELECTOR,
  TOAST_THREAD_SELECTOR,
  lockedToastPlace,
  toastDockFrame,
  toastFrameStyle,
  type Box,
  type ToastFrame,
  type ToastPlace,
} from "../toastPlacement";

let returnTo: HTMLElement | null = null;

function rememberReturn(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return;
  if (target.closest(".action-toasts")) return;
  returnTo = target;
}

function restoreReturn() {
  const el = returnTo;
  returnTo = null;
  if (!el?.isConnected) return;
  el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}

/** Move focus to the newest toast without taking it when the toast first appears. */
export function focusLatestActionToast(): boolean {
  if (typeof document === "undefined") return false;
  const toasts = document.querySelectorAll<HTMLElement>(".action-toasts .action-toast:not(.is-leaving)");
  const latest = toasts[toasts.length - 1];
  if (!latest) return false;
  rememberReturn(document.activeElement);
  latest.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  return true;
}

function readBox(el: Element | null): Box | null {
  if (!(el instanceof HTMLElement)) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return null;
  return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
}

function measureToastFrame(lock?: ToastPlace): ToastFrame {
  const sidebar = document.querySelector(TOAST_SIDEBAR_SELECTOR) ?? document.querySelector('[data-slot="sidebar"]');
  const thread = document.querySelector(TOAST_THREAD_SELECTOR);
  return toastDockFrame(
    readBox(sidebar),
    readBox(sidebar?.querySelector(TOAST_ACCOUNT_SELECTOR) ?? document.querySelector(TOAST_ACCOUNT_SELECTOR)),
    readBox(thread),
    readBox(thread?.querySelector(TOAST_HEADER_SELECTOR) ?? document.querySelector(TOAST_HEADER_SELECTOR)),
    { width: window.innerWidth, height: window.innerHeight },
    readBox(document.querySelector(TOAST_LIST_SELECTOR)),
    {
      sidebarOpen: getAppPrefs().sidebarOpen,
      lock,
      // Indexing / syncing / sending bars (plus update card and typeahead)
      // stack in the sidebar footer; the toast docks above the topmost.
      obstacles: [...(sidebar?.querySelectorAll(TOAST_FOOTER_BAR_SELECTOR) ?? [])].map(readBox),
      floatingSend: readBox(document.querySelector(TOAST_FLOATING_SEND_SELECTOR)),
    },
  );
}

function sameFrame(prev: ToastFrame, next: ToastFrame): boolean {
  return (
    prev.place === next.place &&
    prev.top === next.top &&
    prev.right === next.right &&
    prev.bottom === next.bottom &&
    prev.left === next.left &&
    prev.width === next.width
  );
}

type ToastFrames = { current: ToastFrame; sidebar: ToastFrame; list: ToastFrame; thread: ToastFrame };

function measureToastFrames(): ToastFrames {
  return {
    current: measureToastFrame(),
    sidebar: measureToastFrame("sidebar"),
    list: measureToastFrame("list"),
    thread: measureToastFrame("thread"),
  };
}

/** Expanded sidebar above the account chip, the thread list when that nav is gone, or the reading pane. */
function useToastFrames(active: boolean): ToastFrames | null {
  const [frames, setFrames] = useState<ToastFrames | null>(null);
  const sidebarOpen = useAppPrefs().sidebarOpen;

  useLayoutEffect(() => {
    if (!active) {
      setFrames(null);
      return;
    }
    const measure = () => {
      const next = measureToastFrames();
      setFrames((prev) => {
        if (
          prev &&
          sameFrame(prev.current, next.current) &&
          sameFrame(prev.sidebar, next.sidebar) &&
          sameFrame(prev.list, next.list) &&
          sameFrame(prev.thread, next.thread)
        ) {
          return prev;
        }
        return next;
      });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(document.documentElement);
    const mutate = new MutationObserver(measure);
    mutate.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "data-state", "data-collapsible"] });
    for (const el of document.querySelectorAll(`${TOAST_SIDEBAR_SELECTOR}, [data-slot="sidebar"], .thread-pane, .compose-new, .mail-main, .list-pane`)) {
      resize.observe(el);
    }
    measure();
    window.addEventListener("resize", measure);
    return () => {
      resize.disconnect();
      mutate.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active, sidebarOpen]);

  return frames;
}

function ToastSpinner() {
  return (
    <span className="action-toast-spinner" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.2" />
        <circle
          cx="8"
          cy="8"
          r="6.25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="11 29"
        />
      </svg>
    </span>
  );
}

type ShownToast = { toast: ActionToast; leaving: boolean; place: ToastPlace };

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ActionToasts() {
  const live = useActionToasts();
  const [shown, setShown] = useState<ShownToast[]>([]);
  const announcement = useToastAnnouncement();
  useShortcutBindings();
  const hoverRef = useRef(false);
  const hoverCount = useRef(0);
  const focusRef = useRef(false);
  const liveFrames = useToastFrames(shown.length > 0);
  const frames = shown.length > 0 ? liveFrames ?? measureToastFrames() : null;

  useEffect(() => {
    if (!isUiPreviewEnv()) return;
    const w = window as Window & {
      __z8lToast?: { push: typeof pushActionToast; pause: typeof pauseActionToasts; resume: typeof resumeActionToasts };
    };
    w.__z8lToast = { push: pushActionToast, pause: pauseActionToasts, resume: resumeActionToasts };
    return () => {
      delete w.__z8lToast;
    };
  }, []);

  const syncPause = () => {
    if (hoverRef.current || focusRef.current) pauseActionToasts();
    else resumeActionToasts();
  };

  useEffect(() => {
    return () => {
      hoverRef.current = false;
      focusRef.current = false;
      resumeActionToasts();
    };
  }, []);

  useEffect(() => {
    const reduce = prefersReducedMotion();
    const born = measureToastFrame().place;
    setShown((prev) => {
      const liveById = new Map(live.map((toast) => [toast.id, toast]));
      const next: ShownToast[] = [];
      for (const item of prev) {
        const fresh = liveById.get(item.toast.id);
        if (fresh) next.push({ toast: fresh, leaving: false, place: item.place });
        else if (!reduce && item.leaving) next.push(item);
        else if (!reduce) next.push({ ...item, leaving: true });
      }
      for (const toast of live) {
        if (!next.some((item) => item.toast.id === toast.id)) {
          next.push({ toast, leaving: false, place: lockedToastPlace(undefined, born) });
        }
      }
      return next;
    });
  }, [live]);

  useEffect(() => {
    if (shown.length > 0) return;
    hoverRef.current = false;
    hoverCount.current = 0;
    focusRef.current = false;
    resumeActionToasts();
  }, [shown.length]);

  useEffect(() => {
    const leaving = shown.filter((item) => item.leaving).map((item) => item.toast.id);
    if (leaving.length === 0) return;
    const timer = window.setTimeout(() => {
      setShown((prev) => prev.filter((item) => !item.leaving || !leaving.includes(item.toast.id)));
    }, TOAST_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  const places: ToastPlace[] = ["list", "sidebar", "thread"];
  const piles = shown.length === 0 || !frames ? null : places.map((place) => {
    const group = shown.filter((item) => item.place === place);
    if (group.length === 0) return null;
    const frame = frames[place];
    return (
    <div
      key={place}
      className={["action-toasts", `is-${frame.place}`].join(" ")}
      style={toastFrameStyle(frame) as CSSProperties}
    >
      <div
        className="action-toast-stack"
        onMouseEnter={() => {
          hoverCount.current += 1;
          hoverRef.current = true;
          syncPause();
        }}
        onMouseLeave={() => {
          hoverCount.current = Math.max(0, hoverCount.current - 1);
          hoverRef.current = hoverCount.current > 0;
          syncPause();
        }}
        onFocusCapture={(event) => {
          focusRef.current = true;
          rememberReturn(event.relatedTarget);
          syncPause();
        }}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          const root = event.currentTarget.closest(".action-toasts")?.parentElement;
          if (next instanceof Node && root?.contains(next)) return;
          focusRef.current = false;
          syncPause();
        }}
      >
      {group.map(({ toast, leaving }, index) => (
        <div
          key={toast.id}
          className={[
            leaving ? "action-toast is-leaving" : "action-toast",
            toast.layout === "todo-removed" ? "is-todo-removed" : "",
            toast.detail || toast.secondary ? "is-ask" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-toast-id={toast.id}
          data-depth={group.length - 1 - index}
          data-tone={toast.tone}
          role={toast.tone === "error" ? "alert" : toast.tone === "busy" ? "status" : undefined}
          aria-busy={toast.tone === "busy" ? true : undefined}
          tabIndex={-1}
          onClick={(event) => {
            if (leaving) return;
            const target = event.target;
            if (target instanceof Element && target.closest(".action-toast-button")) return;
            dismissActionToast(toast.id);
            restoreReturn();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              dismissActionToast(toast.id);
              restoreReturn();
              return;
            }
            if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
              event.stopPropagation();
              if (event.target !== event.currentTarget) return;
              event.preventDefault();
              returnTo = null;
              if (toast.action && !toast.action.disabled) {
                if (!toast.action.keep) dismissActionToast(toast.id);
                toast.action.run();
                return;
              }
              actions().undoToast(toast.id);
            }
          }}
        >
          {toast.detail || toast.secondary ? (
            <div className="action-toast-ask">
              {toast.lead === "star" ? (
                <span className="action-toast-lead is-star" aria-hidden>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.8 6.1 20.7l1.2-6.6L2.5 9.5l6.6-.9L12 2.5z" />
                  </svg>
                </span>
              ) : null}
              <p className="action-toast-copy">
                <span className="action-toast-title">{toast.verb}</span>
                {toast.detail ? <span className="action-toast-detail">{toast.detail}</span> : null}
              </p>
            </div>
          ) : (
            <>
              {toast.layout === "todo-removed" ? (
                <span className="action-toast-lead" aria-hidden>
                  <Icon name="todoCircleCheck" size={15} />
                </span>
              ) : null}
              <p className="action-toast-copy">
                {toast.tone === "busy" && toast.progress !== "indeterminate" ? <ToastSpinner /> : null}
                {toastCopy(toast.verb, toast.count)}
              </p>
            </>
          )}
          {toast.layout === "todo-removed" && (toast.action || toast.undoable) ? (
            <span className="action-toast-divider" aria-hidden />
          ) : null}
          {toast.detail || toast.secondary ? (
            toast.action || toast.secondary ? (
            <div className="action-toast-actions">
              {toast.secondary ? (
                <button
                  type="button"
                  className="action-toast-undo action-toast-button is-ghost"
                  onClick={(event) => {
                    event.stopPropagation();
                    returnTo = null;
                    dismissActionToast(toast.id);
                    toast.secondary?.run();
                  }}
                >
                  {toast.secondary.label}
                </button>
              ) : null}
              {toast.action ? (
                <button
                  type="button"
                  className={["action-toast-undo", "action-toast-button", toast.action.paint ? `is-${toast.action.paint}` : ""].filter(Boolean).join(" ")}
                  data-toast-retry=""
                  disabled={toast.action.disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (toast.action?.disabled) return;
                    returnTo = null;
                    if (!toast.action?.keep) dismissActionToast(toast.id);
                    toast.action?.run();
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>
            ) : null
          ) : toast.action ? (
            <button
              type="button"
              className={["action-toast-undo", "action-toast-button", toast.action.label === "Undo" ? "" : "is-link"].filter(Boolean).join(" ")}
              data-toast-retry=""
              disabled={toast.action.disabled}
              onClick={(event) => {
                event.stopPropagation();
                if (toast.action?.disabled) return;
                returnTo = null;
                if (!toast.action?.keep) dismissActionToast(toast.id);
                toast.action?.run();
              }}
            >
              {toast.action.label}
              {toast.layout === "todo-removed" ? (
                <Keycaps parts={shortcutKeyParts(getBinding("undo"))} />
              ) : null}
            </button>
          ) : toast.undoable ? (
            <button
              type="button"
              className="action-toast-undo action-toast-button"
              data-toast-undo=""
              onClick={(event) => {
                event.stopPropagation();
                returnTo = null;
                actions().undoToast(toast.id);
              }}
            >
              Undo
            </button>
          ) : null}
          {toast.progress ? (
            <div
              className={toast.progress === "countdown" ? "action-toast-bar is-countdown" : "action-toast-bar"}
              role="progressbar"
              aria-label={toastCopy(toast.verb, toast.count)}
            >
              <span
                key={`${toast.verb}-${toast.progressMs ?? 0}`}
                style={
                  toast.progress === "countdown" && toast.progressMs
                    ? { animationDuration: `${toast.progressMs}ms` }
                    : undefined
                }
              />
            </div>
          ) : null}
        </div>
      ))}
      </div>
    </div>
    );
  });

  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {piles}
    </>
  );
}
