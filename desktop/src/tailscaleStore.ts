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
  typers: [],
};

const listeners = new Set<() => void>();
let snapshot: TailscaleSnapshot = EMPTY;
let started = false;

function emit() {
  for (const listener of listeners) listener();
}

function apply(next: TailscaleSnapshot) {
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
  void desktopAPI()?.setTailscaleIdentity?.({ email, name });
}

export function reportTailscaleTyping(ids: string[], typing: boolean) {
  void desktopAPI()?.setTailscaleTyping?.({ ids, typing });
}

export function useThreadTypers(
  conversation: { gmailThreadID?: string },
  messages: Message[],
): TailscaleTyper[] {
  const status = useTailscale();
  const local = typingKeySet(conversation, messages);
  return status.typers.filter((typer) => idsOverlap(local, typer.ids));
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
