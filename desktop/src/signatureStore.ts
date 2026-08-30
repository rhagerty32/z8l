import { useSyncExternalStore } from "react";
import {
  defaultSignature,
  type MailSignature,
} from "./mailSignature";

const STORAGE_KEY = "z8l-signature";
const listeners = new Set<() => void>();

function load(): MailSignature {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSignature();
    const parsed = JSON.parse(raw) as Partial<MailSignature>;
    return { ...defaultSignature(), ...parsed, blocks: parsed.blocks ?? defaultSignature().blocks };
  } catch {
    return defaultSignature();
  }
}

let signature: MailSignature = load();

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
