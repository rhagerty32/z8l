import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { COMPOSER_COMMAND_EVENT, composerIsActive, type ComposerCommand } from "../composerCommands";
import { eventMatchesShortcut, getBinding, isRecordingShortcut } from "../shortcuts";
import { restoreComposerTrigger } from "./ComposerSizeMenu";
import { cycleLaterFocus, LaterPicker, type LaterPickerHandle } from "./LaterPicker";

const PAD = 8;

/** Prefer above the send control. The toolbar sits under the draft, so the picker opens upward. */
function placeScheduleMenu(trigger: DOMRect, width: number, height: number) {
  const maxLeft = Math.max(PAD, window.innerWidth - PAD - width);
  const maxTop = Math.max(PAD, window.innerHeight - PAD - height);
  let left = trigger.right - width;
  left = Math.min(Math.max(left, PAD), maxLeft);
  let top = trigger.top - 6 - height;
  if (top < PAD) top = trigger.bottom + 6;
  top = Math.min(Math.max(top, PAD), maxTop);
  return { left, top };
}

export function SendLaterMenu({
  disabled,
  unavailable,
  onSchedule,
}: {
  disabled: boolean;
  unavailable?: string | null;
  onSchedule: (sendAt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<LaterPickerHandle>(null);
  const restoreFocus = useRef(false);
  // Schedule clears the draft and disables the clock in the same turn as close.
  // Hold it enabled for one focus so the presence ring can land, then release on blur.
  const [returnHold, setReturnHold] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const openRef = useRef(open);
  openRef.current = open;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const close = useCallback((restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  }, []);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeScheduleMenu(rect, menu.offsetWidth, menu.offsetHeight);
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const menu = menuRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (menu) ro.observe(menu);
    const raf = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open || !restoreFocus.current) return;
    restoreFocus.current = false;
    const trigger = triggerRef.current;
    if (trigger?.disabled) {
      setReturnHold(true);
      return;
    }
    restoreComposerTrigger(trigger);
  }, [open]);

  useLayoutEffect(() => {
    if (!returnHold) return;
    const trigger = triggerRef.current;
    restoreComposerTrigger(trigger);
    const drop = () => setReturnHold(false);
    trigger?.addEventListener("blur", drop);
    return () => trigger?.removeEventListener("blur", drop);
  }, [returnHold]);

  useEffect(() => {
    const onCommand = (event: Event) => {
      if ((event as CustomEvent<ComposerCommand>).detail !== "send-later") return;
      const wrap = rootRef.current?.closest(".composer-wrap");
      if (!(wrap instanceof HTMLElement) || !composerIsActive(wrap)) return;
      if (disabledRef.current) return;
      setOpen(true);
    };
    window.addEventListener(COMPOSER_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMPOSER_COMMAND_EVENT, onCommand);
  }, []);

  useEffect(() => {
    const onScheduleShortcut = (event: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      if (!eventMatchesShortcut(event, "scheduleSend")) return;
      if (disabledRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (openRef.current) pickerRef.current?.submitCustom();
      else setOpen(true);
    };
    window.addEventListener("keydown", onScheduleShortcut, true);
    return () => window.removeEventListener("keydown", onScheduleShortcut, true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest(".sched-cal-popover")) return;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      event.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (pickerRef.current?.handleEscape()) return;
        close(true);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        const calendar = document.querySelector<HTMLElement>(".sched-cal-popover");
        cycleLaterFocus(calendar ?? menuRef.current, event.shiftKey ? -1 : 1);
        return;
      }
      if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.closest(".send-later-add-form, button, [role='menuitem'], .sched-cal-popover")) return;
        event.preventDefault();
        pickerRef.current?.submitCustom();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, close]);

  return (
    <div className="send-later" ref={rootRef}>
      <button
        ref={triggerRef}
        className={open ? "composer-send-chevron is-active" : "composer-send-chevron"}
        type="button"
        data-composer-tool=""
        disabled={disabled && !returnHold}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Schedule send"
        title="Schedule send"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((on) => !on)}
      >
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="menu send-later-menu"
              data-z8l-menu=""
              role="dialog"
              aria-label="Schedule send"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <LaterPicker
                ref={pickerRef}
                heading="Schedule send"
                confirmLabel="Schedule"
                confirmTitle="Schedule"
                confirmShortcut={getBinding("scheduleSend")}
                aroundLabel="Sends around"
                unavailable={unavailable}
                disabled={disabled}
                onConfirm={(iso) => {
                  onSchedule(iso);
                  close(true);
                }}
                onCancel={() => close(true)}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
