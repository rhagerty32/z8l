/** Local snooze (v1). No Gmail snooze API exists in this repo. macOS banners are scheduled from the main process. */
import {
  claimLegacyStorage,
  localStateAccount,
  scopedStorageKey,
  subscribeLocalStateAccount,
} from "./localStateAccount.ts";

const STORAGE_KEY = "z8l.snoozes";

export type SnoozePreset = {
  id: string;
  label: string;
  until: Date;
};

type Resurface = {
  at: string;
  holdUnread: boolean;
};

type SnoozeState = {
  until: Record<string, string>;
  resurfaced: Record<string, Resurface>;
};

const listeners = new Set<() => void>();
let snoozes: SnoozeState = loadSnoozes();
let watchTimer: number | null = null;
let watchStarted = false;
let watchOnDue: ((ids: string[]) => void) | null = null;

function emptyState(): SnoozeState {
  return { until: {}, resurfaced: {} };
}

function loadSnoozes(): SnoozeState {
  try {
    const raw = localStorage.getItem(scopedStorageKey(STORAGE_KEY));
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<SnoozeState>;
    return {
      until: parsed.until && typeof parsed.until === "object" ? parsed.until : {},
      resurfaced: parsed.resurfaced && typeof parsed.resurfaced === "object" ? parsed.resurfaced : {},
    };
  } catch {
    return emptyState();
  }
}

function persist(next: SnoozeState) {
  // Signed out / account unknown: keep snoozes in memory only. Writing the
  // legacy key here would hand them to whichever account signs in next.
  if (!localStateAccount()) return;
  try {
    localStorage.setItem(scopedStorageKey(STORAGE_KEY), JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function commit(next: SnoozeState) {
  snoozes = next;
  persist(next);
  emit();
  // A snooze set for sooner than the armed timer (or the only snooze being
  // cleared) must move the wake-up, not wait out the old schedule (up to 1h).
  scheduleSnoozeWatch();
}

function scheduleSnoozeWatch() {
  if (!watchStarted || typeof window === "undefined") return;
  if (watchTimer != null) window.clearTimeout(watchTimer);
  const next = nextSnoozeDueAt();
  const delay = next == null ? 60 * 60 * 1000 : Math.min(Math.max(next - Date.now(), 250), 60 * 60 * 1000);
  watchTimer = window.setTimeout(tickSnoozeWatch, delay);
}

function tickSnoozeWatch() {
  const ids = takeDueSnoozes();
  if (ids.length) watchOnDue?.(ids);
  scheduleSnoozeWatch();
}

// Account switch / sign-out: reload this account's snoozes (or none), never
// carry the previous account's into the new mailbox.
subscribeLocalStateAccount((account, previous) => {
  if (account && !previous) claimLegacyStorage(STORAGE_KEY);
  snoozes = account ? loadSnoozes() : emptyState();
  emit();
  scheduleSnoozeWatch();
});

export function subscribeSnoozes(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnoozedUntil(id: string): string | null {
  return snoozes.until[id] ?? null;
}

export function isSnoozed(id: string, now = Date.now()): boolean {
  const until = snoozes.until[id];
  if (!until) return false;
  return new Date(until).getTime() > now;
}

export function getResurfacedAt(id: string): string | null {
  return snoozes.resurfaced[id]?.at ?? null;
}

export function holdsResurfaceUnread(id: string): boolean {
  return Boolean(snoozes.resurfaced[id]?.holdUnread);
}

export function snoozedCount(now = Date.now()): number {
  return Object.keys(snoozes.until).filter((id) => isSnoozed(id, now)).length;
}

export function listActiveSnoozes(now = Date.now()): { id: string; until: string }[] {
  return Object.entries(snoozes.until)
    .filter(([, when]) => new Date(when).getTime() > now)
    .map(([id, until]) => ({ id, until }));
}

export function setSnoozeUntil(id: string, until: Date) {
  const iso = until.toISOString();
  const resurfaced = { ...snoozes.resurfaced };
  delete resurfaced[id];
  commit({
    until: { ...snoozes.until, [id]: iso },
    resurfaced,
  });
}

export function clearSnoozeUntil(id: string) {
  if (!snoozes.until[id]) return;
  const until = { ...snoozes.until };
  delete until[id];
  commit({ until, resurfaced: snoozes.resurfaced });
}

export function dismissSnoozeUnread(id: string) {
  const prev = snoozes.resurfaced[id];
  if (!prev?.holdUnread) return;
  commit({
    until: snoozes.until,
    resurfaced: { ...snoozes.resurfaced, [id]: { ...prev, holdUnread: false } },
  });
}

export function takeDueSnoozes(now = Date.now()): string[] {
  const due: string[] = [];
  const until = { ...snoozes.until };
  const resurfaced = { ...snoozes.resurfaced };
  const at = new Date(now).toISOString();
  for (const [id, when] of Object.entries(snoozes.until)) {
    if (new Date(when).getTime() <= now) {
      due.push(id);
      delete until[id];
      resurfaced[id] = { at, holdUnread: true };
    }
  }
  if (due.length) commit({ until, resurfaced });
  return due;
}

export function nextSnoozeDueAt(): number | null {
  let next: number | null = null;
  for (const when of Object.values(snoozes.until)) {
    const ms = new Date(when).getTime();
    if (!Number.isFinite(ms)) continue;
    if (next == null || ms < next) next = ms;
  }
  return next;
}

export function startSnoozeWatch(onDue: (ids: string[]) => void) {
  watchOnDue = onDue;
  if (watchStarted || typeof window === "undefined") return;
  watchStarted = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tickSnoozeWatch();
  });
  tickSnoozeWatch();
}

function atHour(base: Date, hour: number): Date {
  const next = new Date(base);
  next.setHours(hour, 0, 0, 0);
  return next;
}

export function laterToday(now = new Date()): Date {
  const six = atHour(now, 18);
  if (now.getTime() < six.getTime() - 60 * 60 * 1000) return six;
  const plus3 = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  plus3.setMinutes(0, 0, 0);
  return plus3;
}

export function tomorrowMorning(now = new Date()): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  return atHour(next, 8);
}

export function thisWeekend(now = new Date()): Date {
  const day = now.getDay();
  const next = new Date(now);
  if (day === 6) {
    const eight = atHour(now, 8);
    if (now < eight) return eight;
    next.setDate(next.getDate() + 1);
    return atHour(next, 8);
  }
  if (day === 0) {
    const eight = atHour(now, 8);
    if (now < eight) return eight;
    next.setDate(next.getDate() + 6);
    return atHour(next, 8);
  }
  next.setDate(next.getDate() + (6 - day));
  return atHour(next, 8);
}

export function nextMonday(now = new Date()): Date {
  const day = now.getDay();
  const add = day === 0 ? 1 : 8 - day;
  const next = new Date(now);
  next.setDate(next.getDate() + add);
  return atHour(next, 8);
}

export function nextWeekMorning(now = new Date()): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 7);
  return atHour(next, 8);
}

export function snoozePresets(now = new Date()): SnoozePreset[] {
  return [
    { id: "later-today", label: "Later today", until: laterToday(now) },
    { id: "tomorrow", label: "Tomorrow", until: tomorrowMorning(now) },
    { id: "weekend", label: "This weekend", until: thisWeekend(now) },
    { id: "monday", label: "Next Monday", until: nextMonday(now) },
    { id: "next-week", label: "Next week", until: nextWeekMorning(now) },
  ];
}

export function formatSnoozeWhen(date: Date): string {
  return date.toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDatetimeLocalValue(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
