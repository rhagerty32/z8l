import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeAnchoredPopover } from "./ContextMenu";
import {
  formatSnoozeWhen,
  fromDatetimeLocalValue,
  getSnoozedUntil,
  isSnoozed,
  snoozePresets,
  toDatetimeLocalValue,
  tomorrowMorning,
} from "../snooze";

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
  const presets = useMemo(() => snoozePresets(), []);
  const snoozed = isSnoozed(conversationID);
  const until = getSnoozedUntil(conversationID);
  const [custom, setCustom] = useState(() => toDatetimeLocalValue(tomorrowMorning()));
  const [pos, setPos] = useState(() => placeAnchoredPopover(anchor, 240, 280, "end"));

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
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const applyCustom = () => {
    const date = fromDatetimeLocalValue(custom);
    if (!date || date.getTime() <= Date.now()) return;
    onPick(date);
  };

  return createPortal(
    <div
      ref={ref}
      className="snooze-popover"
      data-z8l-snooze=""
      role="dialog"
      aria-label="Remind me later"
      style={{ left: pos.left, top: pos.top }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="snooze-popover-title">Remind me later</div>
      {snoozed && until ? (
        <p className="snooze-popover-current">Snoozed until {formatSnoozeWhen(new Date(until))}</p>
      ) : null}
      {snoozed ? (
        <button type="button" onClick={onWake}>
          Wake now
        </button>
      ) : null}
      {presets.map((preset) => (
        <button key={preset.id} type="button" onClick={() => onPick(preset.until)}>
          {preset.label}
          <span className="snooze-when">{formatSnoozeWhen(preset.until)}</span>
        </button>
      ))}
      <div className="snooze-custom">
        <input
          type="datetime-local"
          aria-label="Pick date and time"
          min={toDatetimeLocalValue(new Date())}
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onClick={(e) => e.stopPropagation()}
        />
        <button type="button" className="snooze-custom-apply" onClick={applyCustom}>
          Set
        </button>
      </div>
    </div>,
    document.body,
  );
}
