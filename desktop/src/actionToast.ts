import { useSyncExternalStore } from "react";

/** Visible stack. Newest stays, older toasts drop off the top. */
export const TOAST_CAP = 3;
/** Calm auto-dismiss. Matches the undo-send window. */
export const TOAST_MS = 5000;
/** Failures give you time to read and retry. */
export const ERROR_TOAST_MS = 10_000;

export type ToastAction = {
  label: string;
  run: () => void;
};

export type ActionToast = {
  id: string;
  verb: string;
  count: number;
  undoable: boolean;
  /** A failure: shown with a Retry-style button instead of Undo, and stays longer. */
  tone?: "error";
  action?: ToastAction;
};

type Toast = ActionToast & {
  expiresAt: number;
  remainingMs: number;
};

let toasts: Toast[] = [];
let snapshot: ActionToast[] = [];
let announcement = "";
let paused = false;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function toastCopy(verb: string, count: number): string {
  const n = Math.max(1, Math.floor(count) || 1);
  return n === 1 ? verb : `${verb} ${n}`;
}

export function toastAnnouncement(verb: string, count: number, undoable: boolean): string {
  const copy = toastCopy(verb, count);
  return undoable ? `${copy}. Undo.` : `${copy}.`;
}

function emit() {
  snapshot = toasts.map(({ id, verb, count, undoable, tone, action }) => ({ id, verb, count, undoable, tone, action }));
  for (const listener of listeners) listener();
}

function speak(text: string) {
  announcement = "";
  emit();
  queueMicrotask(() => {
    announcement = text;
    emit();
  });
}

function clearTimer() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
}

function arm(now = Date.now()) {
  clearTimer();
  if (paused || toasts.length === 0) return;
  const soonest = Math.min(...toasts.map((toast) => toast.expiresAt));
  const delay = Math.max(0, soonest - now);
  timer = setTimeout(() => {
    timer = null;
    sweepActionToasts(Date.now());
    arm(Date.now());
  }, delay);
}

export function getActionToasts(): ActionToast[] {
  return snapshot;
}

export function getToastAnnouncement(): string {
  return announcement;
}

export function subscribeActionToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useActionToasts(): ActionToast[] {
  return useSyncExternalStore(subscribeActionToasts, getActionToasts, getActionToasts);
}

export function pushActionToast(
  input: {
    id?: string;
    verb: string;
    count?: number;
    undoable?: boolean;
    tone?: "error";
    action?: ToastAction;
  },
  now = Date.now(),
): ActionToast {
  const count = Math.max(1, Math.floor(input.count ?? 1) || 1);
  const ms = input.tone === "error" ? ERROR_TOAST_MS : TOAST_MS;
  const toast: Toast = {
    id: input.id ?? `toast-${++seq}`,
    verb: input.verb,
    count,
    undoable: input.undoable !== false,
    tone: input.tone,
    action: input.action,
    remainingMs: ms,
    expiresAt: now + ms,
  };
  toasts = [...toasts.filter((item) => item.id !== toast.id), toast].slice(-TOAST_CAP);
  speak(
    toast.tone === "error"
      ? `${toastCopy(toast.verb, toast.count)}.${toast.action ? ` ${toast.action.label}.` : ""}`
      : toastAnnouncement(toast.verb, toast.count, toast.undoable),
  );
  arm(now);
  return {
    id: toast.id,
    verb: toast.verb,
    count: toast.count,
    undoable: toast.undoable,
    tone: toast.tone,
    action: toast.action,
  };
}

export function dismissActionToast(id: string) {
  const next = toasts.filter((toast) => toast.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
  arm();
}

export function pauseActionToasts(now = Date.now()) {
  if (paused) return;
  paused = true;
  for (const toast of toasts) toast.remainingMs = Math.max(0, toast.expiresAt - now);
  clearTimer();
}

export function resumeActionToasts(now = Date.now()) {
  if (!paused) return;
  paused = false;
  for (const toast of toasts) toast.expiresAt = now + toast.remainingMs;
  emit();
  arm(now);
}

/** Drop toasts whose deadline has passed. A no-op while paused. */
export function sweepActionToasts(now = Date.now()): boolean {
  if (paused) return false;
  const next = toasts.filter((toast) => toast.expiresAt > now);
  if (next.length === toasts.length) return false;
  toasts = next;
  emit();
  return true;
}

export function resetActionToasts() {
  toasts = [];
  snapshot = [];
  announcement = "";
  paused = false;
  seq = 0;
  clearTimer();
}

export function useToastAnnouncement(): string {
  return useSyncExternalStore(subscribeActionToasts, getToastAnnouncement, getToastAnnouncement);
}
