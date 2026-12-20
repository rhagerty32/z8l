import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { toDatetimeLocalValue } from "../snooze";

const WEEKDAY_LABELS = Array.from({ length: 7 }, (_, index) => {
  const sunday = new Date(2024, 0, 7 + index);
  return sunday.toLocaleDateString(undefined, { weekday: "narrow" });
});

function parseLocal(value: string): Date {
  const date = new Date(value);
  if (Number.isFinite(date.getTime())) return date;
  const fallback = new Date();
  fallback.setMinutes(fallback.getMinutes() + 15, 0, 0);
  return fallback;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function monthGrid(year: number, month: number): Date[] {
  const firstWeekday = new Date(year, month, 1).getDay();
  return Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - firstWeekday + index));
}

function withClock(day: Date, clock: Date): Date {
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), clock.getHours(), clock.getMinutes(), 0, 0);
  if (next.getTime() > Date.now()) return next;
  const soon = new Date();
  soon.setMinutes(soon.getMinutes() + 15, 0, 0);
  return soon;
}

function formatMonth(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function clockParts(date: Date): { hour12: number; minute: number; pm: boolean } {
  const hour = date.getHours();
  return { hour12: hour % 12 || 12, minute: date.getMinutes(), pm: hour >= 12 };
}

function withParts(day: Date, parts: { hour12: number; minute: number; pm: boolean }): Date {
  const hour = (parts.hour12 % 12) + (parts.pm ? 12 : 0);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, parts.minute, 0, 0);
}

function TimeFields({ selected, onCommit }: { selected: Date; onCommit: (next: Date) => void }) {
  const parts = clockParts(selected);
  const [hourText, setHourText] = useState(String(parts.hour12));
  const [minuteText, setMinuteText] = useState(String(parts.minute).padStart(2, "0"));
  const hourFocused = useRef(false);
  const minuteFocused = useRef(false);

  useEffect(() => {
    if (!hourFocused.current) setHourText(String(parts.hour12));
    if (!minuteFocused.current) setMinuteText(String(parts.minute).padStart(2, "0"));
  }, [parts.hour12, parts.minute]);

  const commitParts = (patch: Partial<{ hour12: number; minute: number; pm: boolean }>) => {
    onCommit(withParts(selected, { ...parts, ...patch }));
  };

  const commitHour = (raw: string) => {
    const value = Number(raw);
    if (!raw || !Number.isFinite(value)) {
      setHourText(String(parts.hour12));
      return;
    }
    const hour12 = Math.min(12, Math.max(1, value));
    setHourText(String(hour12));
    commitParts({ hour12 });
  };

  const commitMinute = (raw: string) => {
    const value = Number(raw);
    if (!raw || !Number.isFinite(value)) {
      setMinuteText(String(parts.minute).padStart(2, "0"));
      return;
    }
    const minute = Math.min(59, Math.max(0, value));
    setMinuteText(String(minute).padStart(2, "0"));
    commitParts({ minute });
  };

  const onHourKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? 1 : -1;
    const hour12 = ((parts.hour12 - 1 + delta + 12) % 12) + 1;
    setHourText(String(hour12));
    commitParts({ hour12 });
  };

  const onMinuteKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? 1 : -1;
    const minute = (parts.minute + delta + 60) % 60;
    setMinuteText(String(minute).padStart(2, "0"));
    commitParts({ minute });
  };

  return (
    <div className="sched-cal-time">
      <input
        className="sched-cal-hour"
        data-later-item=""
        inputMode="numeric"
        aria-label="Hour"
        value={hourText}
        onFocus={(event) => {
          hourFocused.current = true;
          event.target.select();
        }}
        onBlur={() => {
          hourFocused.current = false;
          commitHour(hourText);
        }}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
          setHourText(digits);
          const value = Number(digits);
          if (digits.length === 2 || (digits.length === 1 && value >= 2)) commitParts({ hour12: Math.min(12, Math.max(1, value)) });
        }}
        onKeyDown={onHourKey}
      />
      <span className="sched-cal-colon" aria-hidden>
        :
      </span>
      <input
        className="sched-cal-minute"
        data-later-item=""
        inputMode="numeric"
        aria-label="Minute"
        value={minuteText}
        onFocus={(event) => {
          minuteFocused.current = true;
          event.target.select();
        }}
        onBlur={() => {
          minuteFocused.current = false;
          commitMinute(minuteText);
        }}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
          setMinuteText(digits);
          const value = Number(digits);
          if (digits.length === 2 || (digits.length === 1 && value >= 6)) {
            commitParts({ minute: Math.min(59, Math.max(0, value)) });
          }
        }}
        onKeyDown={onMinuteKey}
      />
      <div className="sched-cal-ampm" role="group" aria-label="AM or PM">
        <button
          type="button"
          className={parts.pm ? "" : "is-on"}
          data-later-item=""
          aria-pressed={!parts.pm}
          onClick={() => commitParts({ pm: false })}
        >
          AM
        </button>
        <button
          type="button"
          className={parts.pm ? "is-on" : ""}
          data-later-item=""
          aria-pressed={parts.pm}
          onClick={() => commitParts({ pm: true })}
        >
          PM
        </button>
      </div>
    </div>
  );
}

export function ScheduleCalendar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = parseLocal(value);
  const today = startOfDay(new Date());
  const [cursor, setCursor] = useState(() => ({ year: selected.getFullYear(), month: selected.getMonth() }));
  const gridRef = useRef<HTMLDivElement>(null);
  const days = monthGrid(cursor.year, cursor.month);
  const monthIndex = cursor.year * 12 + cursor.month;
  const nowIndex = today.getFullYear() * 12 + today.getMonth();
  const prevDisabled = monthIndex <= nowIndex;
  const nextDisabled = monthIndex >= nowIndex + 24;

  const commit = (next: Date) => {
    onChange(toDatetimeLocalValue(next));
    setCursor({ year: next.getFullYear(), month: next.getMonth() });
  };

  const moveDay = (delta: number) => {
    const next = new Date(selected);
    next.setDate(next.getDate() + delta);
    if (startOfDay(next).getTime() < today.getTime()) return;
    commit(withClock(next, selected));
    gridRef.current?.focus();
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" ? -7 : event.key === "ArrowDown" ? 7 : 0;
    if (!delta || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    moveDay(delta);
  };

  return (
    <div className="sched-cal">
      <div className="sched-cal-head">
        <span className="sched-cal-title">{formatMonth(cursor.year, cursor.month)}</span>
        <div className="sched-cal-nav">
          <button
            type="button"
            className="sched-cal-icon"
            aria-label="Previous month"
            data-later-item=""
            disabled={prevDisabled}
            onClick={() => setCursor((prev) => ({ year: prev.month === 0 ? prev.year - 1 : prev.year, month: prev.month === 0 ? 11 : prev.month - 1 }))}
          >
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            className="sched-cal-icon"
            aria-label="Next month"
            data-later-item=""
            disabled={nextDisabled}
            onClick={() => setCursor((prev) => ({ year: prev.month === 11 ? prev.year + 1 : prev.year, month: prev.month === 11 ? 0 : prev.month + 1 }))}
          >
            <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>
      <div className="sched-cal-weekdays" aria-hidden>
        {WEEKDAY_LABELS.map((label, index) => (
          <span key={`${label}-${index}`}>{label}</span>
        ))}
      </div>
      <div
        ref={gridRef}
        className="sched-cal-grid"
        role="grid"
        aria-label="Choose a day"
        tabIndex={0}
        data-later-item=""
        onKeyDown={onGridKeyDown}
      >
        {days.map((day) => {
          const outside = day.getMonth() !== cursor.month;
          const past = startOfDay(day).getTime() < today.getTime();
          const isSelected = sameDay(day, selected);
          const isToday = sameDay(day, today);
          return (
            <button
              key={`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`}
              type="button"
              role="gridcell"
              className={[
                "sched-cal-day",
                outside ? "is-outside" : "",
                isSelected ? "is-selected" : "",
                isToday ? "is-today" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-label={formatDay(day)}
              aria-pressed={isSelected}
              disabled={past}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                commit(withClock(day, selected));
                gridRef.current?.focus();
              }}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      <TimeFields selected={selected} onCommit={commit} />
    </div>
  );
}

function formatTrigger(value: string): string {
  return parseLocal(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function placeCalendar(trigger: DOMRect, width: number, height: number) {
  const pad = 8;
  const maxLeft = Math.max(pad, window.innerWidth - pad - width);
  const maxTop = Math.max(pad, window.innerHeight - pad - height);
  let left = trigger.left;
  left = Math.min(Math.max(left, pad), maxLeft);
  let top = trigger.top - 6 - height;
  if (top < pad) top = trigger.bottom + 6;
  top = Math.min(Math.max(top, pad), maxTop);
  return { left, top };
}

export type ScheduleWhenFieldHandle = {
  close: () => boolean;
};

export type DayWhenFieldHandle = {
  close: () => boolean;
};

function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function dayValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatDueDay(value: string): string {
  const date = parseDay(value);
  if (!date) return "No due date";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function DayCalendar({
  value,
  onChange,
  onPick,
}: {
  value: string;
  onChange: (value: string) => void;
  onPick: () => void;
}) {
  const selected = parseDay(value);
  const today = startOfDay(new Date());
  const start = selected ?? today;
  const [cursor, setCursor] = useState(() => ({ year: start.getFullYear(), month: start.getMonth() }));
  const gridRef = useRef<HTMLDivElement>(null);
  const days = monthGrid(cursor.year, cursor.month);

  const commit = (next: Date) => {
    onChange(dayValue(next));
    setCursor({ year: next.getFullYear(), month: next.getMonth() });
  };

  const moveDay = (delta: number) => {
    const base = selected ?? today;
    const next = new Date(base);
    next.setDate(next.getDate() + delta);
    commit(next);
    gridRef.current?.focus();
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" ? -7 : event.key === "ArrowDown" ? 7 : 0;
    if (!delta || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    moveDay(delta);
  };

  return (
    <div className="sched-cal">
      <div className="sched-cal-head">
        <span className="sched-cal-title">{formatMonth(cursor.year, cursor.month)}</span>
        <div className="sched-cal-nav">
          <button
            type="button"
            className="sched-cal-icon"
            aria-label="Previous month"
            onClick={() => setCursor((prev) => ({ year: prev.month === 0 ? prev.year - 1 : prev.year, month: prev.month === 0 ? 11 : prev.month - 1 }))}
          >
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            className="sched-cal-icon"
            aria-label="Next month"
            onClick={() => setCursor((prev) => ({ year: prev.month === 11 ? prev.year + 1 : prev.year, month: prev.month === 11 ? 0 : prev.month + 1 }))}
          >
            <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>
      <div className="sched-cal-weekdays" aria-hidden>
        {WEEKDAY_LABELS.map((label, index) => (
          <span key={`${label}-${index}`}>{label}</span>
        ))}
      </div>
      <div ref={gridRef} className="sched-cal-grid" role="grid" aria-label="Choose a due date" tabIndex={0} onKeyDown={onGridKeyDown}>
        {days.map((day) => {
          const outside = day.getMonth() !== cursor.month;
          const isSelected = selected ? sameDay(day, selected) : false;
          const isToday = sameDay(day, today);
          return (
            <button
              key={`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`}
              type="button"
              role="gridcell"
              className={["sched-cal-day", outside ? "is-outside" : "", isSelected ? "is-selected" : "", isToday ? "is-today" : ""]
                .filter(Boolean)
                .join(" ")}
              aria-label={formatDay(day)}
              aria-pressed={isSelected}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                commit(day);
                onPick();
              }}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      <div className="sched-cal-foot">
        <button
          type="button"
          className="sched-cal-link"
          onClick={() => {
            onChange("");
            onPick();
          }}
        >
          Clear
        </button>
        <button
          type="button"
          className="sched-cal-link"
          onClick={() => {
            commit(today);
            onPick();
          }}
        >
          Today
        </button>
      </div>
    </div>
  );
}

export const DayWhenField = forwardRef<
  DayWhenFieldHandle,
  { value: string; onChange: (value: string) => void; disabled?: boolean; label?: string }
>(function DayWhenField({ value, onChange, disabled, label = "Due date" }, ref) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useImperativeHandle(ref, () => ({
    close: () => {
      if (!openRef.current) return false;
      close();
      return true;
    },
  }));

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const next = placeCalendar(trigger.getBoundingClientRect(), popover.offsetWidth, popover.offsetHeight);
    setPos((prev) => (prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true }));
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const frame = window.requestAnimationFrame(() => {
      updatePosition();
      popover?.querySelector<HTMLElement>(".sched-cal-grid")?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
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
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={open ? "settings-text-input ticktick-due-trigger is-open" : "settings-text-input ticktick-due-trigger"}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((on) => !on)}
      >
        <span className={value ? "" : "is-empty"}>{formatDueDay(value)}</span>
        <Calendar size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="sched-cal-popover ticktick-cal-popover"
              data-z8l-menu=""
              role="dialog"
              aria-label="Choose a due date"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <DayCalendar value={value} onChange={onChange} onPick={close} />
            </div>,
            document.body,
          )
        : null}
    </>
  );
});

export const ScheduleWhenField = forwardRef<
  ScheduleWhenFieldHandle,
  { value: string; onChange: (value: string) => void }
>(function ScheduleWhenField({ value, onChange }, ref) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useImperativeHandle(ref, () => ({
    close: () => {
      if (!openRef.current) return false;
      close();
      return true;
    },
  }));

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const next = placeCalendar(trigger.getBoundingClientRect(), popover.offsetWidth, popover.offsetHeight);
    setPos((prev) => (prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true }));
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const frame = window.requestAnimationFrame(() => {
      updatePosition();
      popover?.querySelector<HTMLElement>(".sched-cal-grid")?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={open ? "sched-cal-trigger is-open" : "sched-cal-trigger"}
        data-later-item=""
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((on) => !on)}
      >
        <span>{formatTrigger(value)}</span>
        <Calendar size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="sched-cal-popover"
              data-z8l-menu=""
              role="dialog"
              aria-label="Choose a date and time"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <ScheduleCalendar value={value} onChange={onChange} />
            </div>,
            document.body,
          )
        : null}
    </>
  );
});
