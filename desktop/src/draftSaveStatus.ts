/** Draft-sync phase; only failures are announced, screen-reader-only. */

import { DRAFT_SAVED_MS } from "./sendMotion.ts";

export type DraftSavePhase = "idle" | "saving" | "saved" | "failed";

const phases = new Map<string, DraftSavePhase>();
const listeners = new Set<() => void>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) listener();
}

function clearSavedTimer(key: string) {
  const timer = savedTimers.get(key);
  if (!timer) return;
  clearTimeout(timer);
  savedTimers.delete(key);
}

export function draftSavePhase(key: string): DraftSavePhase {
  return phases.get(key) ?? "idle";
}

export function subscribeDraftSave(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function noteDraftSaving(key: string) {
  if (!key) return;
  clearSavedTimer(key);
  if (phases.get(key) === "saving") return;
  phases.set(key, "saving");
  emit();
}

export function noteDraftSaved(key: string) {
  if (!key) return;
  clearSavedTimer(key);
  phases.set(key, "saved");
  emit();
  savedTimers.set(
    key,
    setTimeout(() => {
      savedTimers.delete(key);
      if (phases.get(key) !== "saved") return;
      phases.set(key, "idle");
      emit();
    }, DRAFT_SAVED_MS),
  );
}

export function noteDraftSaveFailed(key: string) {
  if (!key) return;
  clearSavedTimer(key);
  phases.set(key, "failed");
  emit();
}

export function noteDraftSaveIdle(key: string) {
  if (!key) return;
  clearSavedTimer(key);
  if (!phases.has(key) || phases.get(key) === "idle") return;
  phases.set(key, "idle");
  emit();
}

export function resetDraftSaveStatusForTests() {
  for (const key of [...savedTimers.keys()]) clearSavedTimer(key);
  phases.clear();
  emit();
}
