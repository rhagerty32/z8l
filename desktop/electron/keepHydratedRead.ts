import type { Conversation, InboxTab, Mailbox, Message } from "./types.js";

/**
 * A full-thread fetch started before mark-read can still carry Gmail's UNREAD label.
 * If this thread is already read locally, keep it read.
 */
export function keepHydratedRead<T extends { conversations: Conversation[]; messages: Record<string, Message[]> }>(
  mail: T,
  conversationID: string,
): T {
  const list = mail.messages[conversationID];
  return {
    ...mail,
    conversations: mail.conversations.map((conversation) =>
      conversation.id === conversationID ? { ...conversation, unread: false } : conversation,
    ),
    messages: list
      ? {
          ...mail.messages,
          [conversationID]: list.map((message) => (message.unread ? { ...message, unread: false } : message)),
        }
      : mail.messages,
  };
}

/**
 * A thread fetch started before archive, trash, or spam can still carry Inbox.
 * Keep the mailbox the user already moved it to — except when Gmail has restored a
 * trashed thread to Inbox (a new reply). That must not be pinned back to Trash.
 */
export function shouldKeepLocalMailbox(local: Mailbox, incoming: Mailbox): boolean {
  if (local === incoming) return false;
  if (local === "trash" && incoming === "inbox") return false;
  return true;
}

export function keepLocalMailbox<T extends { conversations: Conversation[] }>(
  mail: T,
  conversationID: string,
  mailbox: Mailbox,
  inboxTab: InboxTab | null,
): T {
  return {
    ...mail,
    conversations: mail.conversations.map((conversation) =>
      conversation.id === conversationID ? { ...conversation, mailbox, inboxTab } : conversation,
    ),
  };
}
