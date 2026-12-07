import { useSyncExternalStore } from "react";
import {
  defaultSignature,
  isPlaceholder,
  type MailSignature,
} from "./mailSignature.ts";

const STORAGE_KEY = "z8l-signature";
const listeners = new Set<() => void>();

/**
 * Loads the saved signature. Rules (idempotent, no version flag):
 * - no saved key: the default, which is off;
 * - saved key: keep the stored `enabled` (an explicit choice);
 * - saved key whose content is still the placeholder template: force off and
 *   write that back once so Settings shows the real state.
 */
export function loadSignature(): MailSignature {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSignature();
    const parsed = JSON.parse(raw) as Partial<MailSignature>;
    const loaded: MailSignature = {
      ...defaultSignature(),
      ...parsed,
      blocks: parsed.blocks ?? defaultSignature().blocks,
    };
    if (loaded.enabled && isPlaceholder(loaded)) {
      const off = { ...loaded, enabled: false };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(off));
      } catch {
        // Storage full or unavailable: still load it switched off.
      }
      return off;
    }
    return loaded;
  } catch {
    return defaultSignature();
  }
}

let signature: MailSignature = loadSignature();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeSignature(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSignature() {
  return signature;
}

export function setSignature(next: MailSignature | ((prev: MailSignature) => MailSignature)) {
  signature = typeof next === "function" ? next(signature) : next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(signature));
  emit();
}

export function useSignature() {
  return useSyncExternalStore(subscribeSignature, getSignature, getSignature);
}
