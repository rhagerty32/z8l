import { isOwnMessage } from "./person.ts";
import type { Conversation, Message } from "./types";

/**
 * Gmail's Sent folder is every thread with a sent message, including replies that are still in the inbox.
 * A thread whose mailbox is only "inbox" still belongs here.
 */
export function belongsInSentBox(
  conversation: Pick<Conversation, "mailbox" | "forwardParentID">,
  messages: Pick<Message, "from" | "fromSelf" | "isDraft" | "scheduledAt">[],
  selfEmails: Set<string>,
): boolean {
  if (conversation.forwardParentID) return false;
  if (conversation.mailbox === "trash" || conversation.mailbox === "spam") return false;
  if (conversation.mailbox === "sent") return true;
  return messages.some((message) => !message.isDraft && !message.scheduledAt && isOwnMessage(message, selfEmails));
}
