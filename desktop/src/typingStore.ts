import { useSyncExternalStore } from "react";
import { desktopAPI, type TypingSnapshot, type TypingStreamView } from "./desktopApi";
import { idsOverlap, typingKeySet } from "./threadFingerprint";
import { streamForThread } from "./typingStream";
import type { Message } from "./types";

const EMPTY: TypingSnapshot = { typers: [], streams: [] };

const listeners = new Set<() => void>();
let snapshot: TypingSnapshot = EMPTY;
let started = false;

function emit() {
  for (const listener of listeners) listener();
}

function apply(next: TypingSnapshot) {
  // An older main process answers without `streams`; treat that as none.
  const normalized: TypingSnapshot = { typers: next.typers ?? [], streams: next.streams ?? [] };
  if (JSON.stringify(normalized) === JSON.stringify(snapshot)) return;
  snapshot = normalized;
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
  stream: TypingStreamView | null = null,
) {
  desktopAPI()?.setTyping?.({ ids, typing, email: who.email, name: who.name, stream });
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

/**
 * The counterpart's live-typing stream for this thread, or null. Gating
 * (opt-in, expected counterpart, addressed to me, this pair's room) lives in
 * typingStream.streamForThread; text is only ever rendered through here.
 */
export function useThreadStream(input: {
  enabled: boolean;
  selfEmail: string;
  counterpart: string | null;
  roomId: string | null;
}) {
  const status = useTyping();
  return streamForThread({ ...input, streams: status.streams });
}

/** Whether the counterpart announced live-typing ready on this pair's room. */
export function useCounterpartStreamReady(input: {
  enabled: boolean;
  selfEmail: string;
  counterpart: string | null;
  roomId: string | null;
}): boolean {
  return useThreadStream(input) !== null;
}
