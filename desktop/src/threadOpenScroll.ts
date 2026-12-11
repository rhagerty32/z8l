/** Where the thread scroller should land when a conversation first opens. */

export type ThreadOpenScroll =
  | { kind: "unread"; messageID: string }
  | { kind: "pending" }
  | { kind: "end" };

export function firstUnreadMessageId(
  messages: readonly { id: string; unread?: boolean; isDraft?: boolean }[],
): string | null {
  return messages.find((message) => message.unread && !message.isDraft)?.id ?? null;
}

export function threadOpenScroll(input: {
  messages: readonly { id: string; from: string; unread?: boolean; isDraft?: boolean }[];
  conversationUnread: boolean;
  selfEmails?: Iterable<string>;
}): ThreadOpenScroll {
  if (input.messages.length === 0) return { kind: "pending" };
  const unreadId = firstUnreadMessageId(input.messages);
  if (unreadId) return { kind: "unread", messageID: unreadId };
  if (input.conversationUnread) {
    const self = new Set([...input.selfEmails ?? []].map((email) => email.trim().toLowerCase()));
    const firstOther = input.messages.find(
      (message) => !message.isDraft && message.from.includes("@") && !self.has(message.from.toLowerCase()),
    );
    if (firstOther) return { kind: "unread", messageID: firstOther.id };
  }
  return { kind: "end" };
}
