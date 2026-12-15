import { useSyncExternalStore } from "react";

/** Visible stack. Newest stays, older toasts drop off the top. */
export const TOAST_CAP = 3;
/** Auto-dismiss. Long enough to hit Undo, short enough that a pile does not linger. */
export const TOAST_MS = 3500;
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
  /** Figma-specific toast chrome (icon, divider, undo keycap). */
  layout?: "todo-removed";
  /** A failure stays longer and offers Retry. A busy toast stays until it is dismissed. */
  tone?: "error" | "busy";
  /** Indeterminate bar for work that has no byte count, such as fetching an attachment. */
  progress?: "indeterminate";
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
  snapshot = toasts.map(({ id, verb, count, undoable, layout, tone, progress, action }) => ({
    id,
    verb,
    count,
    undoable,
    layout,
    tone,
    progress,
    action,
  }));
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

/** Undo and Retry stay while the pointer or focus is on the stack. A plain notice still leaves. */
function holdsForInteraction(toast: Toast): boolean {
  return toast.undoable || Boolean(toast.action);
}

function isSticky(toast: Toast): boolean {
  return toast.tone === "busy";
}

function tickingToasts(): Toast[] {
  return toasts.filter((toast) => !isSticky(toast) && !(paused && holdsForInteraction(toast)));
}

function arm(now = Date.now()) {
  clearTimer();
  const ticking = tickingToasts();
  if (ticking.length === 0) return;
  const soonest = Math.min(...ticking.map((toast) => toast.expiresAt));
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
    tone?: "error" | "busy";
    progress?: "indeterminate";
    action?: ToastAction;
    /** Override default dismiss time (ms). */
    ttlMs?: number;
    layout?: ActionToast["layout"];
  },
  now = Date.now(),
): ActionToast {
  const count = Math.max(1, Math.floor(input.count ?? 1) || 1);
  const sticky = input.tone === "busy";
  const ms = input.ttlMs ?? (input.tone === "error" ? ERROR_TOAST_MS : TOAST_MS);
  const layout = input.layout ?? (input.verb === "Removed from To do" ? "todo-removed" : undefined);
  const toast: Toast = {
    id: input.id ?? `toast-${++seq}`,
    verb: input.verb,
    count,
    undoable: sticky ? false : input.undoable !== false,
    layout,
    tone: input.tone,
    progress: input.progress,
    action: sticky ? undefined : input.action,
    remainingMs: ms,
    expiresAt: sticky ? Number.POSITIVE_INFINITY : now + ms,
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
    layout: toast.layout,
    tone: toast.tone,
    progress: toast.progress,
    action: toast.action,
  };
}

/** Change the words on an existing toast. A count tick stays quiet. A new step is announced. */
export function updateActionToast(id: string, verb: string) {
  const toast = toasts.find((item) => item.id === id);
  if (!toast || toast.verb === verb) return;
  const announce = stepKey(toast.verb) !== stepKey(verb);
  toast.verb = verb;
  if (announce) {
    speak(toast.tone === "error" ? `${verb}.` : `${verb}.`);
    return;
  }
  emit();
}

function stepKey(verb: string): string {
  return verb.replace(/\d+/g, "#");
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
  for (const toast of toasts) {
    if (!holdsForInteraction(toast)) continue;
    toast.remainingMs = Math.max(0, toast.expiresAt - now);
  }
  arm(now);
}

export function resumeActionToasts(now = Date.now()) {
  if (!paused) return;
  paused = false;
  for (const toast of toasts) {
    if (!holdsForInteraction(toast)) continue;
    toast.expiresAt = now + toast.remainingMs;
  }
  emit();
  arm(now);
}

/** Drop toasts whose deadline has passed. Undo and Retry wait while the stack is paused. */
export function sweepActionToasts(now = Date.now()): boolean {
  const next = toasts.filter((toast) => isSticky(toast) || (paused && holdsForInteraction(toast)) || toast.expiresAt > now);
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
