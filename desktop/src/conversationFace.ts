import type { Conversation, Message } from "./types";

/** One stand-in message so list, search, and waiting can run without the thread loaded. */
export function faceMessages(conversation: Conversation): Message[] {
  if (conversation.messageCount == null && !conversation.preview && !conversation.lastFrom) return [];
  return [
    {
      id: `${conversation.id}:face`,
      conversationID: conversation.id,
      from: conversation.lastFrom || conversation.participantEmails[0] || "",
      fromName: conversation.lastFromName,
      sentAt: conversation.scheduledAt || conversation.lastMessageAt,
      body: conversation.preview ?? "",
      recipientEmails: [],
      attachments: [],
      isDraft: conversation.hasDraft || undefined,
      scheduledAt: conversation.scheduledAt,
    },
  ];
}

export function messagesForList(conversation: Conversation, stored: Message[] | undefined): Message[] {
  if (stored && stored.length > 0) return stored;
  return faceMessages(conversation);
}
