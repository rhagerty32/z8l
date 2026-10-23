import { Plus } from "lucide-react";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Icon } from "../icons";
import type { ShortcutBinding } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";
import {
  addSchedulePreset,
  listCustomSchedulePresets,
  listSchedulePresets,
  removeSchedulePreset,
  resolveSchedulePreset,
  subscribeSchedulePresets,
  suggestedPresetLabel,
  type CustomSchedulePreset,
  type RelativeUnit,
  type SchedulePreset,
} from "../schedulePresets";
import { formatSnoozeWhen, toDatetimeLocalValue } from "../snooze";
import { EmptyState } from "./EmptyState";

function defaultLocalDatetime(): string {
  const date = new Date();
  date.setMinutes(date.getMinutes() + 15, 0, 0);
  return toDatetimeLocalValue(date);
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

function parseTimeInput(value: string): { hour: number; minute: number } {
  const [hour = "9", minute = "0"] = value.split(":");
  return { hour: Number(hour) || 0, minute: Number(minute) || 0 };
}

function timeInputValue(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const emptyDraft = {
  kind: "timeOfDay" as CustomSchedulePreset["kind"],
  label: "",
  hour: 9,
  minute: 0,
  days: 2,
  amount: 2,
  unit: "hours" as RelativeUnit,
};

const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const J_BINDING: ShortcutBinding = { key: "j" };
const K_BINDING: ShortcutBinding = { key: "k" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };

function isAddFormField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest(".send-later-add-form") && target.closest("input, select, textarea"));
}

function laterItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-later-item]")).filter(
    (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
  );
}

/** Tab trap: cycle actionable picker controls. Shift moves backward. */
export function cycleLaterFocus(root: HTMLElement | null, direction: 1 | -1) {
  if (!root) return;
  const items = laterItems(root);
  if (!items.length) return;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const current = active ? items.indexOf(active) : -1;
  let nextIndex: number;
  if (current >= 0) {
    nextIndex = (current + direction + items.length) % items.length;
  } else if (active && root.contains(active)) {
    const following = items.findIndex(
      (el) => (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    );
    if (direction > 0) nextIndex = following >= 0 ? following : 0;
    else if (following > 0) nextIndex = following - 1;
    else nextIndex = items.length - 1;
  } else {
    nextIndex = direction > 0 ? 0 : items.length - 1;
  }
  items[nextIndex]?.focus({ preventScroll: true });
}

export function LaterDialogHints() {
  return (
    <p className="send-later-footer">
      <span>
        <ShortcutKeys binding={UP_BINDING} />
        <ShortcutKeys binding={DOWN_BINDING} />
        <ShortcutKeys binding={J_BINDING} />
        <ShortcutKeys binding={K_BINDING} />
        move
      </span>
      <span>
        <ShortcutKeys binding={ENTER_BINDING} />
        confirm
      </span>
      <span>
        <ShortcutKeys binding={ESCAPE_BINDING} />
        close
      </span>
    </p>
  );
}

export type LaterPickerHandle = {
  submitCustom: () => void;
  handleEscape: () => boolean;
};

export const LaterPicker = forwardRef<
  LaterPickerHandle,
  {
    heading: string;
    confirmLabel: string;
    confirmTitle?: string;
    confirmShortcut?: ShortcutBinding;
    aroundLabel: string;
    currentNote?: string | null;
    extra?: ReactNode;
    unavailable?: string | null;
    disabled?: boolean;
    onConfirm: (iso: string) => void;
    onCancel: () => void;
  }
>(function LaterPicker(
  {
    heading,
    confirmLabel,
    confirmTitle,
    confirmShortcut,
    aroundLabel,
    currentNote,
    extra,
    unavailable,
    disabled,
    onConfirm,
    onCancel,
  },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const addFormRef = useRef<HTMLFormElement>(null);
  const [when, setWhen] = useState(defaultLocalDatetime);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const customPresets = useSyncExternalStore(
    subscribeSchedulePresets,
    listCustomSchedulePresets,
    listCustomSchedulePresets,
  );
  const presets = listSchedulePresets();
  const whenRef = useRef(when);
  whenRef.current = when;
  const unavailableRef = useRef(unavailable);
  unavailableRef.current = unavailable;
  const addingRef = useRef(adding);
  addingRef.current = adding;

  const confirmIso = (iso: string) => {
    if (unavailableRef.current) {
      setError(unavailableRef.current);
      return false;
    }
    if (Date.parse(iso) <= Date.now()) {
      setError("Choose a time in the future.");
      return false;
    }
    setError(null);
    onConfirm(iso);
    return true;
  };

  const submitCustom = () => {
    const iso = localInputToIso(whenRef.current);
    if (!iso) {
      setError("Choose a date and time.");
      return;
    }
    confirmIso(iso);
  };

  useImperativeHandle(ref, () => ({
    submitCustom,
    handleEscape: () => {
      if (!addingRef.current) return false;
      setAdding(false);
      return true;
    },
  }));

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const focusFirst = () => {
      if (root.contains(document.activeElement) && document.activeElement !== root) return;
      laterItems(root)[0]?.focus({ preventScroll: true });
    };
    focusFirst();
    const frame = window.requestAnimationFrame(focusFirst);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const skipAddCloseFocus = useRef(true);
  useEffect(() => {
    if (adding) {
      const field = addFormRef.current?.querySelector<HTMLElement>("select, input");
      field?.focus();
      return;
    }
    if (skipAddCloseFocus.current) {
      skipAddCloseFocus.current = false;
      return;
    }
    rootRef.current?.querySelector<HTMLElement>(".send-later-add")?.focus();
  }, [adding]);

  const pickPreset = (preset: SchedulePreset) => {
    confirmIso(resolveSchedulePreset(preset).toISOString());
  };

  const savePreset = () => {
    const base =
      draft.kind === "timeOfDay"
        ? { kind: "timeOfDay" as const, hour: draft.hour, minute: draft.minute }
        : draft.kind === "inDays"
          ? { kind: "inDays" as const, days: Math.max(1, Math.round(draft.days)), hour: draft.hour, minute: draft.minute }
          : { kind: "relative" as const, amount: Math.max(1, Math.round(draft.amount)), unit: draft.unit };
    const label = draft.label.trim() || suggestedPresetLabel(base);
    addSchedulePreset({ ...base, label });
    setDraft(emptyDraft);
    setAdding(false);
  };

  const moveLaterFocus = (direction: 1 | -1) => {
    const items = laterItems(rootRef.current);
    if (!items.length) return;
    const active = document.activeElement;
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
    const next =
      current < 0
        ? direction > 0
          ? items[0]
          : items[items.length - 1]
        : items[(current + direction + items.length) % items.length];
    next?.focus({ preventScroll: true });
  };

  const onPickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const down = event.key === "ArrowDown" || event.key === "j" || event.key === "J";
    const up = event.key === "ArrowUp" || event.key === "k" || event.key === "K";
    if (!down && !up) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (isAddFormField(event.target)) return;
    event.preventDefault();
    moveLaterFocus(down ? 1 : -1);
  };

  const confirmKeys = confirmShortcut ?? ENTER_BINDING;

  return (
    <div ref={rootRef} className="send-later-picker" onKeyDown={onPickerKeyDown}>
      <div className="send-later-head">
        <span className="send-later-kicker">{heading}</span>
      </div>
      {currentNote ? <p className="send-later-note">{currentNote}</p> : null}
      {extra}
      <section className="send-later-well">
        <div className="send-later-kicker">Presets</div>
        {presets.length === 0 ? (
          <EmptyState
            compact
            icon="snooze"
            title="No presets yet"
            detail="Add one for the times you use most."
          />
        ) : (
          <div className="send-later-presets" role="listbox" aria-label="Schedule presets">
            {presets.map((preset) => {
              const whenDate = resolveSchedulePreset(preset);
              const custom = customPresets.some((item) => item.id === preset.id);
              return (
                <div key={preset.id} className="send-later-preset-row">
                  <button
                    type="button"
                    className="send-later-preset"
                    role="option"
                    data-later-item=""
                    disabled={disabled}
                    onClick={() => pickPreset(preset)}
                  >
                    <span>{preset.label}</span>
                    <span className="send-later-preset-when">{formatSnoozeWhen(whenDate)}</span>
                  </button>
                  {custom ? (
                    <button
                      type="button"
                      className="send-later-preset-remove"
                      data-later-item=""
                      aria-label={`Remove ${preset.label}`}
                      onClick={(event) => {
                        const items = laterItems(rootRef.current);
                        const index = items.indexOf(event.currentTarget);
                        removeSchedulePreset(preset.id);
                        requestAnimationFrame(() => {
                          const nextItems = laterItems(rootRef.current);
                          const fallback = nextItems[Math.min(Math.max(index, 0), nextItems.length - 1)] ?? nextItems[0];
                          fallback?.focus();
                        });
                      }}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        {adding ? (
          <form
            ref={addFormRef}
            className="send-later-add-form"
            onSubmit={(event) => {
              event.preventDefault();
              savePreset();
            }}
          >
            <div className="send-later-kicker">New preset</div>
            <label className="send-later-field">
              <span>Kind</span>
              <select
                value={draft.kind}
                onChange={(event) =>
                  setDraft((prev) => ({ ...prev, kind: event.target.value as CustomSchedulePreset["kind"] }))
                }
              >
                <option value="timeOfDay">Time of day</option>
                <option value="inDays">In a number of days</option>
                <option value="relative">From now</option>
              </select>
            </label>
            {draft.kind === "relative" ? (
              <div className="send-later-add-split">
                <label className="send-later-field">
                  <span>Amount</span>
                  <input
                    type="number"
                    min={1}
                    value={draft.amount}
                    onChange={(event) => setDraft((prev) => ({ ...prev, amount: Number(event.target.value) || 1 }))}
                  />
                </label>
                <label className="send-later-field">
                  <span>Unit</span>
                  <select
                    value={draft.unit}
                    onChange={(event) => setDraft((prev) => ({ ...prev, unit: event.target.value as RelativeUnit }))}
                  >
                    <option value="minutes">Minutes</option>
                    <option value="hours">Hours</option>
                    <option value="days">Days</option>
                  </select>
                </label>
              </div>
            ) : null}
            {draft.kind === "inDays" ? (
              <label className="send-later-field">
                <span>Days from now</span>
                <input
                  type="number"
                  min={1}
                  value={draft.days}
                  onChange={(event) => setDraft((prev) => ({ ...prev, days: Number(event.target.value) || 1 }))}
                />
              </label>
            ) : null}
            {draft.kind !== "relative" ? (
              <label className="send-later-field">
                <span>Time</span>
                <input
                  type="time"
                  value={timeInputValue(draft.hour, draft.minute)}
                  onChange={(event) => setDraft((prev) => ({ ...prev, ...parseTimeInput(event.target.value) }))}
                />
              </label>
            ) : null}
            <label className="send-later-field">
              <span>Name</span>
              <input
                type="text"
                value={draft.label}
                placeholder={suggestedPresetLabel(draft)}
                onChange={(event) => setDraft((prev) => ({ ...prev, label: event.target.value }))}
              />
            </label>
            <div className="send-later-actions">
              <button type="button" className="ghost-chip" data-later-item="" onClick={() => setAdding(false)}>
                Cancel
                <ShortcutKeys binding={ESCAPE_BINDING} />
              </button>
              <button type="submit" className="primary-chip" data-later-item="">
                Save preset
                <ShortcutKeys binding={ENTER_BINDING} />
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="send-later-add" data-later-item="" onClick={() => setAdding(true)}>
            <Plus size={12} strokeWidth={2} aria-hidden />
            Add preset
          </button>
        )}
      </section>
      <section className="send-later-well send-later-custom">
        <div className="send-later-kicker">Custom time</div>
        <label className="send-later-field">
          <span>Date and time</span>
          <input
            type="datetime-local"
            data-later-item=""
            value={when}
            min={defaultLocalDatetime()}
            onChange={(event) => {
              setWhen(event.target.value);
              setError(null);
            }}
          />
        </label>
        {unavailable && !error ? <p className="send-later-hint">{unavailable}</p> : null}
        {when && !unavailable ? (
          <p className="send-later-hint">
            {aroundLabel} {formatScheduledLocal(localInputToIso(when) ?? when)}
          </p>
        ) : null}
        {error ? <EmptyState compact align="start" tone="error" icon="close" title={error} /> : null}
      </section>
      <div className="send-later-actions">
        <button type="button" className="ghost-chip" data-later-item="" onClick={onCancel}>
          Cancel
          <ShortcutKeys binding={ESCAPE_BINDING} />
        </button>
        <button
          type="button"
          className="primary-chip"
          data-later-item=""
          disabled={disabled || Boolean(unavailable)}
          title={confirmTitle}
          onClick={submitCustom}
        >
          {confirmLabel}
          <ShortcutKeys binding={confirmKeys} />
        </button>
      </div>
    </div>
  );
});
