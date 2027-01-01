import type { Conversation, Message } from "./types";

export type PluginKind = "grok" | "muse" | "slack" | "linear" | "ticktick" | "gohighlevel";

export type PluginModalRequest = {
  kind: PluginKind;
  conversationId: string;
  restore: HTMLElement | null;
  /**
   * Frozen conversation + messages for threads that do not live in the
   * store (synthesized CRM threads). The host uses this instead of
   * resolving `conversationId` against the mailbox.
   */
  payload?: { conversation: Conversation; messages: Message[] };
};

let current: PluginModalRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function pluginModalSnapshot(): PluginModalRequest | null {
  return current;
}

export function subscribePluginModal(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openPluginModal(next: PluginModalRequest) {
  current = next;
  emit();
}

export function closePluginModal() {
  if (!current) return;
  current = null;
  emit();
}
