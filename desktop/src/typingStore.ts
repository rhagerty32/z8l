import { useSyncExternalStore } from "react";
import { desktopAPI, type TypingSnapshot } from "./desktopApi";
import { idsOverlap, typingKeySet } from "./threadFingerprint";
import type { Message } from "./types";

const EMPTY: TypingSnapshot = { typers: [] };

const listeners = new Set<() => void>();
let snapshot: TypingSnapshot = EMPTY;
let started = false;

function emit() {
  for (const listener of listeners) listener();
}

function apply(next: TypingSnapshot) {
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  emit();
}

function ensureStarted() {
  if (started) return;
  started = true;
  const api = desktopAPI();
  if (!api?.typing) return;
  void api.typing().then(apply).catch(() => {
    /* ignore */
  });
  api.onTyping?.(apply);
}

export function subscribeTyping(listener: () => void) {
  ensureStarted();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTyping() {
  ensureStarted();
  return snapshot;
}

export function useTyping() {
  return useSyncExternalStore(subscribeTyping, getTyping, getTyping);
}

export function reportTyping(
  ids: string[],
  typing: boolean,
  who: { email: string; name: string },
) {
  desktopAPI()?.setTyping?.({ ids, typing, email: who.email, name: who.name });
}

export function typerLabel(typer: { email: string; name: string }): string {
  const name = typer.name.trim();
  const email = typer.email.trim();
  if (name && name.toLowerCase() !== email.toLowerCase() && !name.includes("@")) return name;
  return email || name || "Someone";
}

export function useThreadTypers(
  conversation: { gmailThreadID?: string },
  messages: Message[],
) {
  const status = useTyping();
  const local = typingKeySet(conversation, messages);
  return status.typers.filter((typer) => idsOverlap(local, typer.ids));
}
