import { useSyncExternalStore } from "react";

/** Visible stack. Newest stays, older toasts drop off the top. */
export const TOAST_CAP = 3;
/** Auto-dismiss. A second and a half is enough to hit Undo; ⌘Z still works after it leaves. */
export const TOAST_MS = 1_500;
/** Failures give you time to read and retry. */
export const ERROR_TOAST_MS = 10_000;

export type ToastAction = {
  label: string;
  run: () => void;
  /** Leave the toast up. The star button updates it in place. */
  keep?: boolean;
  disabled?: boolean;
  /** Filled color for an ask button. */
  paint?: "star" | "baja";
};

export type ActionToast = {
  id: string;
  verb: string;
  count: number;
  undoable: boolean;
  /** Second line under the title. */
  detail?: string;
  /** Figma-specific toast chrome (icon, divider, undo keycap). */
  layout?: "todo-removed";
  /** A star mark beside the title. */
  lead?: "star";
  /** Stays until it is dismissed, without the busy spinner. */
  hold?: boolean;
  /** A failure stays longer and offers Retry. A busy toast stays until it is dismissed. */
  tone?: "error" | "busy";
  /** Indeterminate bar for work with no byte count; countdown fills over the undo window. */
  progress?: "indeterminate" | "countdown";
  /** Countdown duration (the undo window), for the fill animation. */
  progressMs?: number;
  action?: ToastAction;
  secondary?: ToastAction;
};

type Toast = ActionToast & {
  expiresAt: number;
  remainingMs: number;
  onClose?: () => void;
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
  snapshot = toasts.map(({ id, verb, count, undoable, detail, layout, lead, hold, tone, progress, progressMs, action, secondary }) => ({
    id,
    verb,
    count,
    undoable,
    detail,
    layout,
    lead,
    hold,
    tone,
    progress,
    progressMs,
    action,
    secondary,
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
  return toast.tone === "busy" || toast.hold === true;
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
    progress?: "indeterminate" | "countdown";
    progressMs?: number;
    action?: ToastAction;
    secondary?: ToastAction;
    /** Override default dismiss time (ms). */
    ttlMs?: number;
    layout?: ActionToast["layout"];
    lead?: ActionToast["lead"];
    hold?: boolean;
    detail?: string;
    onClose?: () => void;
  },
  now = Date.now(),
): ActionToast {
  const count = Math.max(1, Math.floor(input.count ?? 1) || 1);
  const sticky = input.tone === "busy" || input.hold === true;
  const ms = input.ttlMs ?? (input.tone === "error" ? ERROR_TOAST_MS : TOAST_MS);
  const layout = input.layout ?? (input.verb === "Removed from To do" ? "todo-removed" : undefined);
  const toast: Toast = {
    id: input.id ?? `toast-${++seq}`,
    verb: input.verb,
    count,
    undoable: sticky ? false : input.undoable !== false,
    detail: input.detail,
    layout,
    lead: input.lead,
    hold: input.hold,
    tone: input.tone,
    progress: input.progress,
    progressMs: input.progressMs,
    action: input.tone === "busy" ? undefined : input.action,
    secondary: input.secondary,
    onClose: input.onClose,
    remainingMs: ms,
    expiresAt: sticky ? Number.POSITIVE_INFINITY : now + ms,
  };
  const next = [...toasts.filter((item) => item.id !== toast.id), toast];
  const removed = next.length > TOAST_CAP ? next.slice(0, next.length - TOAST_CAP) : [];
  toasts = next.slice(-TOAST_CAP);
  for (const item of removed) item.onClose?.();
  speak(
    toast.detail
      ? `${toast.verb} ${toast.detail}`
      : toast.tone === "error"
        ? `${toastCopy(toast.verb, toast.count)}.${toast.action ? ` ${toast.action.label}.` : ""}`
        : toastAnnouncement(toast.verb, toast.count, toast.undoable),
  );
  arm(now);
  return {
    id: toast.id,
    verb: toast.verb,
    count: toast.count,
    undoable: toast.undoable,
    detail: toast.detail,
    layout: toast.layout,
    lead: toast.lead,
    hold: toast.hold,
    tone: toast.tone,
    progress: toast.progress,
    progressMs: toast.progressMs,
    action: toast.action,
    secondary: toast.secondary,
  };
}

export function patchActionToast(
  id: string,
  patch: {
    verb?: string;
    detail?: string;
    action?: ToastAction;
    hold?: boolean;
    ttlMs?: number;
    clearActions?: boolean;
    lead?: ActionToast["lead"];
    undoable?: boolean;
    progress?: ActionToast["progress"];
    progressMs?: number;
  },
  now = Date.now(),
) {
  const toast = toasts.find((item) => item.id === id);
  if (!toast) return;
  const verbChanged = patch.verb !== undefined && patch.verb !== toast.verb;
  if (patch.verb !== undefined) toast.verb = patch.verb;
  if (patch.detail !== undefined) toast.detail = patch.detail;
  if (patch.lead !== undefined) toast.lead = patch.lead;
  if (patch.clearActions) {
    toast.action = undefined;
    toast.secondary = undefined;
  } else if (patch.action) {
    toast.action = patch.action;
  }
  if (patch.hold !== undefined) toast.hold = patch.hold;
  if (patch.undoable !== undefined) toast.undoable = patch.undoable;
  if ("progress" in patch) toast.progress = patch.progress;
  if ("progressMs" in patch) toast.progressMs = patch.progressMs;
  if (patch.hold === false || patch.ttlMs !== undefined) {
    const ms = patch.ttlMs ?? TOAST_MS;
    toast.remainingMs = ms;
    toast.expiresAt = now + ms;
  }
  if (verbChanged) {
    speak(
      toast.detail
        ? `${toast.verb} ${toast.detail}`
        : toastAnnouncement(toast.verb, toast.count, toast.undoable),
    );
    arm(now);
    return;
  }
  emit();
  arm(now);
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

function closeRemoved(removed: Toast[]) {
  for (const toast of removed) toast.onClose?.();
}

function clearPauseIfEmpty() {
  if (toasts.length === 0) paused = false;
}

export function dismissActionToast(id: string) {
  const removed = toasts.filter((toast) => toast.id === id);
  const next = toasts.filter((toast) => toast.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  clearPauseIfEmpty();
  emit();
  arm();
  closeRemoved(removed);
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
  const keep = (toast: Toast) => isSticky(toast) || (paused && holdsForInteraction(toast)) || toast.expiresAt > now;
  const removed = toasts.filter((toast) => !keep(toast));
  if (removed.length === 0) return false;
  toasts = toasts.filter(keep);
  clearPauseIfEmpty();
  emit();
  closeRemoved(removed);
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
