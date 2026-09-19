import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatSnoozeWhen, getSnoozedUntil, isSnoozed } from "../snooze";
import { placeAnchoredPopover } from "./ContextMenu";
import { LaterPicker, type LaterPickerHandle } from "./LaterPicker";

export function SnoozePopover({
  conversationID,
  anchor,
  onPick,
  onWake,
  onClose,
}: {
  conversationID: string;
  anchor: DOMRect;
  onPick: (until: Date) => void;
  onWake: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<LaterPickerHandle>(null);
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
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pickerRef.current?.handleEscape()) return;
        onClose();
      }
      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (target?.closest(".send-later-add-form, [data-later-item], button, [role='menuitem']")) return;
        e.preventDefault();
        pickerRef.current?.submitCustom();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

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
        onConfirm={(iso) => onPick(new Date(iso))}
        onCancel={onClose}
      />
    </div>,
    document.body,
  );
}
