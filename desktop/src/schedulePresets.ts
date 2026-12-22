const STORAGE_KEY = "z8l.schedulePresets";
const SEND_MINUTE = 8;

export type RelativeUnit = "minutes" | "hours" | "days";

export type SchedulePreset =
  | { id: string; label: string; kind: "builtin"; builtin: BuiltinScheduleId }
  | { id: string; label: string; kind: "timeOfDay"; hour: number; minute: number }
  | { id: string; label: string; kind: "inDays"; days: number; hour: number; minute: number }
  | { id: string; label: string; kind: "relative"; amount: number; unit: RelativeUnit };

export type BuiltinScheduleId =
  | "in-1-hour"
  | "later-today"
  | "tomorrow-morning"
  | "tomorrow-afternoon"
  | "next-monday";

export type CustomSchedulePreset = Exclude<SchedulePreset, { kind: "builtin" }>;

const BUILTINS: SchedulePreset[] = [
  { id: "in-1-hour", label: "In 1 hour", kind: "builtin", builtin: "in-1-hour" },
  { id: "later-today", label: "Later today", kind: "builtin", builtin: "later-today" },
  { id: "tomorrow-morning", label: "Tomorrow morning", kind: "builtin", builtin: "tomorrow-morning" },
  { id: "tomorrow-afternoon", label: "Tomorrow afternoon", kind: "builtin", builtin: "tomorrow-afternoon" },
  { id: "next-monday", label: "Next Monday", kind: "builtin", builtin: "next-monday" },
];

function clampHour(value: number): number {
  return Math.min(23, Math.max(0, Math.round(value)));
}

function clampMinute(value: number): number {
  return Math.min(59, Math.max(0, Math.round(value)));
}

function isCustom(value: unknown): value is CustomSchedulePreset {
  if (!value || typeof value !== "object") return false;
  const item = value as CustomSchedulePreset;
  if (!item.id || !item.label) return false;
  if (item.kind === "timeOfDay") {
    return Number.isFinite(item.hour) && Number.isFinite(item.minute);
  }
  if (item.kind === "inDays") {
    return item.days >= 1 && Number.isFinite(item.hour) && Number.isFinite(item.minute);
  }
  if (item.kind === "relative") {
    return item.amount >= 1 && (item.unit === "minutes" || item.unit === "hours" || item.unit === "days");
  }
  return false;
}

function loadCustom(): CustomSchedulePreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isCustom).map((item) => {
      if (item.kind === "timeOfDay") {
        return { ...item, hour: clampHour(item.hour), minute: clampMinute(item.minute) };
      }
      if (item.kind === "inDays") {
        return {
          ...item,
          days: Math.max(1, Math.round(item.days)),
          hour: clampHour(item.hour),
          minute: clampMinute(item.minute),
        };
      }
      return { ...item, amount: Math.max(1, Math.round(item.amount)) };
    });
  } catch {
    return [];
  }
}

function persist(next: CustomSchedulePreset[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

/** Settings sync watches z8l.schedulePresets through the localStorage wrapper. */
export function schedulePresetsStorageKey() {
  return STORAGE_KEY;
}

let customPresets = loadCustom();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeSchedulePresets(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function listCustomSchedulePresets(): CustomSchedulePreset[] {
  return customPresets;
}

/** Re-read custom presets after a remote settings apply. */
export function reloadSchedulePresets() {
  customPresets = loadCustom();
  emit();
}

export function listSchedulePresets(): SchedulePreset[] {
  return [...BUILTINS, ...customPresets];
}

export function addSchedulePreset(preset: Omit<CustomSchedulePreset, "id">): CustomSchedulePreset {
  const next: CustomSchedulePreset = { ...preset, id: crypto.randomUUID() } as CustomSchedulePreset;
  customPresets = [...customPresets, next];
  persist(customPresets);
  emit();
  return next;
}

export function removeSchedulePreset(id: string) {
  const next = customPresets.filter((item) => item.id !== id);
  if (next.length === customPresets.length) return;
  customPresets = next;
  persist(customPresets);
  emit();
}

function atSendTime(base: Date, hour: number): Date {
  const next = new Date(base);
  next.setHours(hour, SEND_MINUTE, 0, 0);
  return next;
}

function scheduleLaterToday(now: Date): Date {
  const six = atSendTime(now, 18);
  if (now.getTime() < six.getTime() - 60 * 60 * 1000) return six;
  const plus3 = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  plus3.setMinutes(SEND_MINUTE, 0, 0);
  return plus3;
}

function scheduleTomorrowMorning(now: Date): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  return atSendTime(next, 8);
}

function scheduleTomorrowAfternoon(now: Date): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  return atSendTime(next, 14);
}

function scheduleNextMonday(now: Date): Date {
  const day = now.getDay();
  const add = day === 0 ? 1 : 8 - day;
  const next = new Date(now);
  next.setDate(next.getDate() + add);
  return atSendTime(next, 8);
}

export function resolveSchedulePreset(preset: SchedulePreset, now = new Date()): Date {
  if (preset.kind === "builtin") {
    if (preset.builtin === "in-1-hour") return new Date(now.getTime() + 60 * 60 * 1000);
    if (preset.builtin === "later-today") return scheduleLaterToday(now);
    if (preset.builtin === "tomorrow-morning") return scheduleTomorrowMorning(now);
    if (preset.builtin === "tomorrow-afternoon") return scheduleTomorrowAfternoon(now);
    return scheduleNextMonday(now);
  }
  if (preset.kind === "timeOfDay") {
    const next = new Date(now);
    next.setHours(clampHour(preset.hour), clampMinute(preset.minute), 0, 0);
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
    return next;
  }
  if (preset.kind === "inDays") {
    const next = new Date(now);
    next.setDate(next.getDate() + Math.max(1, Math.round(preset.days)));
    next.setHours(clampHour(preset.hour), clampMinute(preset.minute), 0, 0);
    return next;
  }
  const amount = Math.max(1, Math.round(preset.amount));
  const ms =
    preset.unit === "minutes" ? amount * 60_000 : preset.unit === "hours" ? amount * 3_600_000 : amount * 86_400_000;
  return new Date(now.getTime() + ms);
}

export function formatClock(hour: number, minute: number): string {
  const date = new Date();
  date.setHours(clampHour(hour), clampMinute(minute), 0, 0);
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function suggestedPresetLabel(
  preset: { label?: string } & (
    | { kind: "timeOfDay"; hour: number; minute: number }
    | { kind: "inDays"; days: number; hour: number; minute: number }
    | { kind: "relative"; amount: number; unit: RelativeUnit }
  ),
): string {
  if (preset.kind === "timeOfDay") return formatClock(preset.hour, preset.minute);
  if (preset.kind === "inDays") {
    const time = formatClock(preset.hour, preset.minute);
    if (preset.days === 1) return `Tomorrow ${time}`;
    return `In ${preset.days} days · ${time}`;
  }
  const unit = preset.amount === 1 ? preset.unit.slice(0, -1) : preset.unit;
  return `In ${preset.amount} ${unit}`;
}
