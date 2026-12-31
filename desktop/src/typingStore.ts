import { useSyncExternalStore } from "react";
import { desktopAPI, type TypingSnapshot, type TypingStreamPeer, type TypingStreamView } from "./desktopApi";
import { idsOverlap, typingKeySet } from "./threadFingerprint";
import type { Message } from "./types";

const EMPTY: TypingSnapshot = { typers: [], streams: [] };

const listeners = new Set<() => void>();
let snapshot: TypingSnapshot = EMPTY;
let started = false;

function emit() {
  for (const listener of listeners) listener();
}

let realSnapshot: TypingSnapshot = EMPTY;
/** Dev-only simulated typists (Labs), merged over the real snapshot. Never sent anywhere. */
let simulatedStreams: TypingStreamPeer[] = [];

function publish() {
  const merged: TypingSnapshot = {
    typers: realSnapshot.typers,
    streams: [...realSnapshot.streams, ...simulatedStreams],
  };
  if (JSON.stringify(merged) === JSON.stringify(snapshot)) return;
  snapshot = merged;
  emit();
}

function apply(next: TypingSnapshot) {
  // An older main process answers without `streams`, or with a single-string
  // `to`; normalize both.
  realSnapshot = {
    typers: next.typers ?? [],
    streams: (next.streams ?? []).map((stream) => ({
      ...stream,
      to: Array.isArray(stream.to) ? stream.to : stream.to ? [stream.to as unknown as string] : [],
    })),
  };
  publish();
}

/** Replace the dev-simulated stream peers (empty array clears them). */
export function setSimulatedStreams(streams: TypingStreamPeer[]) {
  simulatedStreams = streams;
  publish();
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
  streams: TypingStreamView[] = [],
) {
  desktopAPI()?.setTyping?.({ ids, typing, email: who.email, name: who.name, streams });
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
