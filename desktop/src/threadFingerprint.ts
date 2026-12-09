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

/**
 * An RFC Message-ID two mailboxes both have. A Gmail thread id (`g:`) is per account, so it is not a room.
 * Keep this in step with `isSharedTypingId` in supabase/functions/_shared/typingJoin.ts.
 */
export function isSharedTypingId(id: string): boolean {
  if (id.length < 3 || id.length > 200) return false;
  if (id.startsWith("g:")) return false;
  if (/\s/.test(id)) return false;
  return /^[\x21-\x7e]+$/.test(id);
}

/** The Message-IDs to join as typing rooms. At most `cap`, which is what one open thread sends. */
export function sharedTypingIds(keys: string[], cap = 3): string[] {
  const ids: string[] = [];
  for (const key of keys) {
    const id = key.trim().replace(/^<|>$/g, "").trim();
    if (!isSharedTypingId(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= cap) break;
  }
  return ids;
}

export function idsOverlap(local: Set<string>, remote: string[]): boolean {
  if (local.size === 0 || remote.length === 0) return false;
  return remote.some((id) => local.has(id));
}
