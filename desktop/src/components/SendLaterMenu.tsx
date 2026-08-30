import { ChevronDown, Clock } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeContextMenu } from "./ContextMenu";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function defaultLocalDatetime(): string {
  const date = new Date();
  date.setMinutes(date.getMinutes() + 15, 0, 0);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = new Date(trimmed).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function formatScheduledLocal(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SendLaterMenu({
  disabled,
  onSchedule,
}: {
  disabled: boolean;
  onSchedule: (sendAt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState(defaultLocalDatetime);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeContextMenu(
      rect.right - menu.offsetWidth,
      rect.bottom + 4,
      menu.offsetWidth,
      menu.offsetHeight,
    );
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    setWhen(defaultLocalDatetime());
    setError(null);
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

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  const submit = () => {
    const iso = localInputToIso(when);
    if (!iso) {
      setError("Choose a date and time.");
      return;
    }
    if (Date.parse(iso) <= Date.now()) {
      setError("Choose a time in the future.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSchedule(iso);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="send-later" ref={rootRef}>
      <button
        ref={triggerRef}
        className="send send-later-trigger"
        type="button"
        disabled={disabled || busy}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Send later"
        onClick={() => setOpen((on) => !on)}
      >
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="menu send-later-menu"
              data-z8l-menu=""
              role="dialog"
              aria-label="Send later"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <div className="send-later-heading">
                <Clock size={14} strokeWidth={1.75} aria-hidden />
                <span>Send later</span>
              </div>
              <label className="send-later-field">
                <span>Date and time</span>
                <input
                  type="datetime-local"
                  value={when}
                  min={defaultLocalDatetime()}
                  onChange={(event) => {
                    setWhen(event.target.value);
                    setError(null);
                  }}
                />
              </label>
              {when ? <p className="send-later-hint">Sends around {formatScheduledLocal(localInputToIso(when) ?? when)}</p> : null}
              {error ? <p className="send-later-error">{error}</p> : null}
              <div className="send-later-actions">
                <button type="button" className="ghost-chip" onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="primary-chip" disabled={busy} onClick={submit}>
                  Schedule
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
