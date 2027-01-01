import { isOwnMessage } from "./person.ts";
import type { Conversation, Message } from "./types.ts";

/**
 * "You sent last": the newest real message in the thread is yours, so the
 * ball is in their court. Derived from the local cache only — sender vs the
 * account's own addresses (main, send-as aliases, signed-in Google address),
 * or Gmail's SENT label (`fromSelf`) — so it works offline, in every
 * mailbox, and with the sent box turned off.
 *
 * A draft or a scheduled-but-unsent message never counts: it has not been
 * sent yet, and it must not hide the real newest message under it either.
 * A bare emoji reaction is not a reply, so it neither sets nor clears the
 * marker (the same rule the Waiting list uses).
 */

type SentLastMessage = Pick<Message, "from" | "fromSelf" | "isDraft" | "scheduledAt" | "scheduleId" | "reaction">;

/** True when a message has actually been sent (or received) — not a draft, not queued. */
export function isRealMessage(message: Pick<Message, "isDraft" | "scheduledAt" | "scheduleId" | "reaction">): boolean {
  return !message.isDraft && !message.scheduledAt && !message.scheduleId && !message.reaction?.emoji;
}

/** The newest message that counts, skipping drafts, queued sends and reactions on top. */
export function newestRealMessage<T extends SentLastMessage>(messages: readonly T[]): T | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message && isRealMessage(message)) return message;
  }
  return undefined;
}

/** Marker state from loaded messages. `selfEmails` is `selfEmailSet(account, googleEmail)`. */
export function sentLastFromMessages(messages: readonly SentLastMessage[], selfEmails: Set<string>): boolean {
  const last = newestRealMessage(messages);
  return Boolean(last && isOwnMessage(last, selfEmails));
}

/**
 * Marker state for a list row. Loaded messages win (they are live: a send or
 * a new arrival flips the marker with no refresh). Otherwise the durable
 * face stamp (`lastRealFrom` / `lastRealFromSelf`, written by
 * `messageFace`) answers without loading the thread. Older caches without
 * the stamp fall back to `lastFrom` only when no draft or queued send could
 * be the message it names.
 */
export function conversationSentLast(
  conversation: Pick<Conversation, "lastFrom" | "lastRealFrom" | "lastRealFromSelf" | "hasDraft" | "hasScheduled" | "scheduledAt">,
  messages: readonly SentLastMessage[] | undefined,
  selfEmails: Set<string>,
): boolean {
  if (messages && messages.length > 0) return sentLastFromMessages(messages, selfEmails);
  if (conversation.lastRealFrom !== undefined || conversation.lastRealFromSelf) {
    return Boolean(
      conversation.lastRealFromSelf ||
        (conversation.lastRealFrom && selfEmails.has(conversation.lastRealFrom.trim().toLowerCase())),
    );
  }
  if (conversation.hasDraft || conversation.hasScheduled || conversation.scheduledAt) return false;
  const from = conversation.lastFrom?.trim().toLowerCase();
  return Boolean(from && selfEmails.has(from));
}
