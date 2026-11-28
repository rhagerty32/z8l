import { useEffect, useRef } from "react";
import {
  dismissActionToast,
  toastCopy,
  useActionToasts,
  useToastAnnouncement,
  pauseActionToasts,
  resumeActionToasts,
} from "../actionToast";
import { getBinding, useShortcutBindings } from "../shortcuts";
import { actions } from "../store";
import { ShortcutKeys } from "./ShortcutHint";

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
  const latest = document.querySelector<HTMLElement>(".action-toasts .action-toast:last-child");
  if (!latest) return false;
  rememberReturn(document.activeElement);
  latest.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  return true;
}

export function ActionToasts() {
  const toasts = useActionToasts();
  const announcement = useToastAnnouncement();
  useShortcutBindings();
  const undoBinding = getBinding("undo");
  const hoverRef = useRef(false);
  const focusRef = useRef(false);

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

  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {toasts.length > 0 ? (
        <div
          className="action-toasts"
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
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="action-toast"
              data-toast-id={toast.id}
              data-tone={toast.tone}
              role={toast.tone === "error" ? "alert" : undefined}
              tabIndex={-1}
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
                  if (toast.action) {
                    dismissActionToast(toast.id);
                    toast.action.run();
                    return;
                  }
                  actions().undoToast(toast.id);
                }
              }}
            >
              <p className="action-toast-copy">{toastCopy(toast.verb, toast.count)}</p>
              {toast.action ? (
                <button
                  type="button"
                  className="action-toast-undo"
                  data-toast-retry=""
                  onClick={() => {
                    returnTo = null;
                    dismissActionToast(toast.id);
                    toast.action?.run();
                  }}
                >
                  {toast.action.label}
                </button>
              ) : toast.undoable ? (
                <button
                  type="button"
                  className="action-toast-undo"
                  data-toast-undo=""
                  onClick={() => {
                    returnTo = null;
                    actions().undoToast(toast.id);
                  }}
                >
                  Undo
                  <ShortcutKeys binding={undoBinding} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
