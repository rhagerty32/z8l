import { computeUnreadMessageIDs, type UnreadCarrier } from "../electron/jevCore";
import type { Message } from "./types";

const opened = new Map<string, string[]>();

type MailSlice = {
  account: { email: string } | null;
  conversations: { id: string; unread: boolean }[];
  messages: Record<string, Message[]>;
};

export function hasOpenedUnread(conversationID: string): boolean {
  return opened.has(conversationID);
}

export function openedUnreadIds(conversationID: string): string[] {
  return [...(opened.get(conversationID) ?? [])];
}

export function rememberOpenedUnread(conversationID: string, ids: string[]) {
  opened.set(conversationID, ids);
}

export function forgetOpenedUnread(conversationID: string) {
  opened.delete(conversationID);
}

function capture(mail: MailSlice, conversationID: string) {
  if (opened.has(conversationID)) return;
  const list = (mail.messages[conversationID] ?? []) as UnreadCarrier[];
  if (!list.length) return;
  const conversation = mail.conversations.find((item) => item.id === conversationID) ?? null;
  opened.set(conversationID, computeUnreadMessageIDs(conversation, list, mail.account?.email ?? null));
}

/**
 * Remember unread ids for threads that are on screen, and clear per-message
 * unread once a thread leaves the screen so the next open stays chronological.
 */
export function noteVisibleThreads(mail: MailSlice, visible: string[]): Record<string, Message[]> {
  for (const id of visible) capture(mail, id);
  const keep = new Set(visible);
  let messages = mail.messages;
  for (const id of [...opened.keys()]) {
    if (keep.has(id)) continue;
    opened.delete(id);
    const list = messages[id];
    if (!list?.some((message) => message.unread)) continue;
    messages = {
      ...messages,
      [id]: list.map((message) => (message.unread ? { ...message, unread: false } : message)),
    };
  }
  return messages;
}
