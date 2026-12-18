import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  dismissActionToast,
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
import { popThreadQuery } from "../popThread";
import { useAppPrefs } from "../appPrefs";
import { Keycaps } from "./ShortcutHint";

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

const LEAVE_MS = 320;

type ToastFrame = { left: number; width: number };

/** The list card, not the grid track. The track includes the gutter beside the thread. */
function listToastFrame(): ToastFrame | null {
  const pane = document.querySelector<HTMLElement>(".list-pane");
  if (!pane || pane.getClientRects().length === 0) return null;
  const rect = pane.getBoundingClientRect();
  if (rect.width < 40) return null;
  return { left: rect.left, width: rect.width };
}

function useListToastFrame(active: boolean): ToastFrame | null {
  const [frame, setFrame] = useState<ToastFrame | null>(null);

  useLayoutEffect(() => {
    if (!active) return;
    let pane: HTMLElement | null = null;
    const measure = () => {
      const next = document.querySelector<HTMLElement>(".list-pane");
      if (next !== pane) {
        if (pane) observer.unobserve(pane);
        pane = next;
        if (pane) observer.observe(pane);
      }
      const nextFrame = listToastFrame();
      setFrame((prev) => {
        if (!nextFrame && !prev) return prev;
        if (
          nextFrame &&
          prev &&
          Math.abs(prev.left - nextFrame.left) < 0.5 &&
          Math.abs(prev.width - nextFrame.width) < 0.5
        ) {
          return prev;
        }
        return nextFrame;
      });
    };
    const observer = new ResizeObserver(measure);
    const shell = document.querySelector(".shell");
    const gap = document.querySelector('[data-slot="sidebar-gap"]');
    if (shell) observer.observe(shell);
    if (gap) observer.observe(gap);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active]);

  return frame;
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

type ShownToast = { toast: ActionToast; leaving: boolean };

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ActionToasts() {
  const live = useActionToasts();
  const [shown, setShown] = useState<ShownToast[]>([]);
  const announcement = useToastAnnouncement();
  const prefs = useAppPrefs();
  const [sidebarAnchor, setSidebarAnchor] = useState<HTMLElement | null>(null);
  useShortcutBindings();
  const hoverRef = useRef(false);
  const focusRef = useRef(false);
  const listFrame = useListToastFrame(prefs.layoutMode !== "single" && shown.length > 0);

  useLayoutEffect(() => {
    if (prefs.layoutMode !== "single" || !prefs.sidebarOpen || popThreadQuery()) {
      setSidebarAnchor(null);
      return;
    }
    setSidebarAnchor(document.querySelector<HTMLElement>(".sidebar-toast-anchor"));
  }, [prefs.layoutMode, prefs.sidebarOpen]);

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
    setShown((prev) => {
      const liveById = new Map(live.map((toast) => [toast.id, toast]));
      const next: ShownToast[] = [];
      for (const item of prev) {
        const fresh = liveById.get(item.toast.id);
        if (fresh) next.push({ toast: fresh, leaving: false });
        else if (!reduce && item.leaving) next.push(item);
        else if (!reduce) next.push({ ...item, leaving: true });
      }
      for (const toast of live) {
        if (!next.some((item) => item.toast.id === toast.id)) next.push({ toast, leaving: false });
      }
      return next;
    });
  }, [live]);

  useEffect(() => {
    const leaving = shown.filter((item) => item.leaving).map((item) => item.toast.id);
    if (leaving.length === 0) return;
    const timer = window.setTimeout(() => {
      setShown((prev) => prev.filter((item) => !item.leaving || !leaving.includes(item.toast.id)));
    }, LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  const pile = shown.length === 0 ? null : (
    <div
      className={sidebarAnchor ? "action-toasts is-sidebar-dock" : "action-toasts"}
      style={
        !sidebarAnchor && listFrame
          ? ({
              "--toast-left": `${listFrame.left}px`,
              "--toast-width": `${listFrame.width}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <div
        className="action-toast-stack"
        onMouseEnter={() => {
          hoverRef.current = true;
          syncPause();
        }}
        onMouseLeave={() => {
          hoverRef.current = false;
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
          focusRef.current = false;
          syncPause();
        }}
      >
      {shown.map(({ toast, leaving }, index) => (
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
          data-depth={shown.length - 1 - index}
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
              aria-label={sidebarAnchor && toast.action.label === "Undo" ? toast.action.label : undefined}
              title={sidebarAnchor && toast.action.label === "Undo" ? toast.action.label : undefined}
              onClick={(event) => {
                event.stopPropagation();
                if (toast.action?.disabled) return;
                returnTo = null;
                if (!toast.action?.keep) dismissActionToast(toast.id);
                toast.action?.run();
              }}
            >
              {sidebarAnchor && toast.action.label === "Undo" ? <Icon name="undo" size={13} /> : toast.action.label}
              {toast.layout === "todo-removed" && !sidebarAnchor ? (
                <Keycaps parts={shortcutKeyParts(getBinding("undo"))} />
              ) : null}
            </button>
          ) : toast.undoable ? (
            <button
              type="button"
              className="action-toast-undo action-toast-button"
              data-toast-undo=""
              aria-label={sidebarAnchor ? "Undo" : undefined}
              title={sidebarAnchor ? "Undo" : undefined}
              onClick={(event) => {
                event.stopPropagation();
                returnTo = null;
                actions().undoToast(toast.id);
              }}
            >
              {sidebarAnchor ? <Icon name="undo" size={13} /> : "Undo"}
            </button>
          ) : null}
          {toast.progress === "indeterminate" ? (
            <div className="action-toast-bar" role="progressbar" aria-label={toastCopy(toast.verb, toast.count)}>
              <span />
            </div>
          ) : null}
        </div>
      ))}
      </div>
    </div>
  );

  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {pile && sidebarAnchor ? createPortal(pile, sidebarAnchor) : pile}
    </>
  );
}
