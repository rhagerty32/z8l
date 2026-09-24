import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatSnoozeWhen, getSnoozedUntil, isSnoozed } from "../snooze";
import { placeAnchoredPopover, restoreContextMenuFocus } from "./ContextMenu";
import { cycleLaterFocus, LaterDialogHints, LaterPicker, type LaterPickerHandle } from "./LaterPicker";

/** Focus the opener after Esc/Cancel. Reveal a list-row chip before ringing it. */
function restoreSnoozeOpener(target: HTMLElement | null) {
  if (!target?.isConnected) return;
  const paint = () => {
    if (!target.isConnected) return;
    if (target.offsetParent !== null) {
      restoreContextMenuFocus(target);
      return;
    }
    const row = target.closest<HTMLElement>(".conv-row, .pin-cell");
    if (!row || row === target) {
      restoreContextMenuFocus(target);
      return;
    }
    row.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (target.isConnected) restoreContextMenuFocus(target);
    });
  };
  requestAnimationFrame(paint);
}

export function SnoozePopover({
  conversationID,
  anchor,
  onPick,
  onWake,
  onClose,
  returnFocus,
}: {
  conversationID: string;
  anchor: DOMRect;
  onPick: (until: Date) => void;
  onWake: () => void;
  onClose: () => void;
  /** Opener that receives focus and the presence ring after Escape or Cancel. */
  returnFocus?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<LaterPickerHandle>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const close = useCallback((restore: boolean) => {
    const target = restore ? returnFocusRef.current : null;
    onCloseRef.current();
    if (target) restoreSnoozeOpener(target);
  }, []);
  const snoozed = isSnoozed(conversationID);
  const until = getSnoozedUntil(conversationID);
  const [pos, setPos] = useState(() => placeAnchoredPopover(anchor, 352, 420, "end"));

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setPos(placeAnchoredPopover(anchor, el.offsetWidth, el.offsetHeight, "end"));
  }, [anchor]);

  useEffect(() => {
    fit();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [fit]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-z8l-snooze]")) return;
      e.preventDefault();
      close(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (pickerRef.current?.handleEscape()) return;
        close(true);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        cycleLaterFocus(ref.current, e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (target?.closest(".send-later-add-form, button, [role='menuitem']")) return;
        e.preventDefault();
        pickerRef.current?.submitCustom();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [close]);

  return createPortal(
    <div
      ref={ref}
      className="menu send-later-menu"
      data-z8l-menu=""
      data-z8l-snooze=""
      role="dialog"
      aria-label="Remind me later"
      style={{ left: pos.left, top: pos.top }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <LaterPicker
        ref={pickerRef}
        heading="Remind me later"
        confirmLabel="Remind"
        aroundLabel="Reminds around"
        currentNote={snoozed && until ? `Snoozed until ${formatSnoozeWhen(new Date(until))}` : null}
        confirmShortcut={{ key: "enter" }}
        extra={
          snoozed ? (
            <button type="button" className="ghost-chip send-later-wake" data-later-item="" onClick={onWake}>
              Wake now
            </button>
          ) : null
        }
        onConfirm={(iso) => {
          onPick(new Date(iso));
          close(true);
        }}
        onCancel={() => close(true)}
      />
      <LaterDialogHints />
    </div>,
    document.body,
  );
}
