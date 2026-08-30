import type { Message } from "./types";

export function normalizeRfcMessageID(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const id = raw.trim().replace(/^<|>$/g, "").trim();
  return id || undefined;
}

export function rfcIdsFromMessages(messages: Message[], cap = 16): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const id = normalizeRfcMessageID(message.rfcMessageID);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length <= cap) return ids;
  const head = Math.ceil(cap / 2);
  const tail = cap - head;
  return [...ids.slice(0, head), ...ids.slice(ids.length - tail)];
}

export function rfcIdSet(messages: Message[]): Set<string> {
  return new Set(rfcIdsFromMessages(messages, 64));
}

export function gmailTypingKey(threadID: string | undefined): string | undefined {
  const id = threadID?.trim();
  return id ? `g:${id}` : undefined;
}

/** Small shared keys so two mailboxes can match the same thread over UDP. */
export function typingKeysForThread(
  conversation: { gmailThreadID?: string },
  messages: Message[],
): string[] {
  const keys: string[] = [];
  const gmail = gmailTypingKey(conversation.gmailThreadID);
  if (gmail) keys.push(gmail);
  for (const id of rfcIdsFromMessages(messages).slice(-3)) {
    if (!keys.includes(id)) keys.push(id);
  }
  return keys;
}

export function typingKeySet(conversation: { gmailThreadID?: string }, messages: Message[]): Set<string> {
  return new Set(typingKeysForThread(conversation, messages));
}

export function idsOverlap(local: Set<string>, remote: string[]): boolean {
  if (local.size === 0 || remote.length === 0) return false;
  return remote.some((id) => local.has(id));
}
