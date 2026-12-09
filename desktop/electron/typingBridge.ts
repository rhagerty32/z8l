import type { RealtimeChannel } from "./relayRealtime.js";

type TypingBinder = {
  bind(channel: RealtimeChannel | null): void;
};

let binder: TypingBinder | null = null;

/** Main installs the typing presence here. The Gmail relay calls `bindTypingChannel` with its socket. */
export function setTypingBinder(next: TypingBinder | null): void {
  binder = next;
}

export function bindTypingChannel(channel: RealtimeChannel | null): void {
  binder?.bind(channel);
}
