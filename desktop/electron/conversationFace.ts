import type { Conversation, Message } from "./types.js";

const PREVIEW_CHARS = 180;

export type MessageFace = {
  preview: string;
  messageCount: number;
  attachmentCount: number;
  lastFrom: string;
  hasDraft: boolean;
  hasScheduled: boolean;
  scheduledAt?: string;
};

/** Fields the thread list needs from a conversation whose messages stay in SQLite. */
export function messageFace(messages: readonly Message[]): MessageFace {
  const last = messages.at(-1);
  let scheduledAt: string | undefined;
  let hasDraft = false;
  let hasScheduled = false;
  let attachmentCount = 0;
  for (const message of messages) {
    attachmentCount += message.attachments.length;
    if (message.isDraft) hasDraft = true;
    if (message.scheduledAt || message.scheduleId) {
      hasScheduled = true;
      if (message.scheduledAt && (!scheduledAt || message.scheduledAt < scheduledAt)) scheduledAt = message.scheduledAt;
    }
  }
  const text = (last?.body ?? "").replace(/\s+/g, " ").trim();
  const preview = text.length <= PREVIEW_CHARS ? text : `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…`;
  return {
    preview,
    messageCount: messages.length,
    attachmentCount,
    lastFrom: last?.from ?? "",
    hasDraft,
    hasScheduled,
    scheduledAt,
  };
}

/** Same conversation object when the face is already current. */
export function withMessageFace<T extends Conversation>(conversation: T, messages: readonly Message[]): T {
  const face = messageFace(messages);
  if (
    (conversation.preview ?? "") === face.preview &&
    conversation.messageCount === face.messageCount &&
    conversation.attachmentCount === face.attachmentCount &&
    (conversation.lastFrom ?? "") === face.lastFrom &&
    Boolean(conversation.hasDraft) === face.hasDraft &&
    Boolean(conversation.hasScheduled) === face.hasScheduled &&
    (conversation.scheduledAt ?? "") === (face.scheduledAt ?? "")
  ) {
    return conversation;
  }
  return {
    ...conversation,
    preview: face.preview,
    messageCount: face.messageCount,
    attachmentCount: face.attachmentCount,
    lastFrom: face.lastFrom,
    hasDraft: face.hasDraft || undefined,
    hasScheduled: face.hasScheduled || undefined,
    scheduledAt: face.scheduledAt,
  };
}
