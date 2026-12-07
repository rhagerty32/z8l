import { useEffect, useSyncExternalStore } from "react";
import { desktopAPI, type TailscaleSnapshot, type TailscaleTyper } from "./desktopApi";
import { idsOverlap, typingKeySet } from "./threadFingerprint";
import type { Message } from "./types";

const EMPTY: TailscaleSnapshot = {
  cliFound: false,
  backendState: "unknown",
  connected: false,
  listening: false,
  help: "Tailscale status is only available in the z8l desktop app.",
  tailnet: null,
  self: null,
  peers: [],
  activeUsers: [],
  typers: [],
};

const listeners = new Set<() => void>();
let snapshot: TailscaleSnapshot = EMPTY;
let started = false;

function emit() {
  for (const listener of listeners) listener();
}

let everConnected = false;
let received = false;
/** True once this session has seen Tailscale connected, so a later Starting reads as "Reconnecting". */
export function tailscaleWasConnected() {
  return everConnected;
}
/** False until the first status arrives from main. */
export function tailscaleReceived() {
  return received;
}

function apply(next: TailscaleSnapshot) {
  received = true;
  if (next.connected) everConnected = true;
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  emit();
}

function ensureStarted() {
  if (started) return;
  started = true;
  const api = desktopAPI();
  if (!api?.tailscale) return;
  void api.tailscale().then(apply).catch(() => {
    /* ignore */
  });
  api.onTailscale?.(apply);
}

export function subscribeTailscale(listener: () => void) {
  ensureStarted();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTailscale() {
  ensureStarted();
  return snapshot;
}

export function useTailscale() {
  return useSyncExternalStore(subscribeTailscale, getTailscale, getTailscale);
}

export function syncTailscaleIdentity(email: string, name: string) {
  desktopAPI()?.setTailscaleIdentity?.({ email, name });
}

export function reportTailscaleTyping(ids: string[], typing: boolean) {
  desktopAPI()?.setTailscaleTyping?.({ ids, typing });
}

export function useThreadTypers(
  conversation: { gmailThreadID?: string },
  messages: Message[],
): TailscaleTyper[] {
  const status = useTailscale();
  const local = typingKeySet(conversation, messages);
  return status.typers.filter((typer) => idsOverlap(local, typer.ids));
}

export function usePersonActive(email: string): boolean {
  const status = useTailscale();
  const key = email.trim().toLowerCase();
  if (!key) return false;
  const self = status.self?.loginName.trim().toLowerCase();
  if (self && self === key) return false;
  return (status.activeUsers ?? []).some((user) => user.email.trim().toLowerCase() === key && user.active);
}

export function useTailscaleIdentitySync(email: string, name: string) {
  useEffect(() => {
    syncTailscaleIdentity(email, name);
  }, [email, name]);
}

export function typerLabel(typer: { email: string; name: string }): string {
  const name = typer.name.trim();
  const email = typer.email.trim();
  if (name && name.toLowerCase() !== email.toLowerCase() && !name.includes("@")) return name;
  return email || name || "Someone";
}

export function formatLastSeen(seenAt: number, now = Date.now()): string {
  const sec = Math.max(0, Math.round((now - seenAt) / 1000));
  if (sec < 12) return "Active now";
  if (sec < 60) return `Last seen ${sec}s ago`;
  if (sec < 3600) return `Last seen ${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `Last seen ${Math.floor(sec / 3600)}h ago`;
  return `Last seen ${Math.floor(sec / 86400)}d ago`;
}
