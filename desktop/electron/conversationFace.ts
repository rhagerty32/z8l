import type { Conversation, ConversationInvite, Message } from "./types.js";
import { conversationEsignFace, type ConversationEsign } from "./esignParse.js";
import { conversationInviteFace, sameInviteFace } from "./inviteFace.js";
import { isCalendarFile } from "./inviteDetect.js";
import { listPreviewText } from "./reactionPreview.js";

const PREVIEW_CHARS = 180;

export type MessageFace = {
  preview: string;
  messageCount: number;
  attachmentCount: number;
  lastFrom: string;
  hasDraft: boolean;
  hasScheduled: boolean;
  scheduledAt?: string;
  invite?: ConversationInvite;
  esign?: ConversationEsign;
};

function sameEsign(a: ConversationEsign | undefined, b: ConversationEsign | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.signed === b.signed &&
    a.total === b.total &&
    a.kind === b.kind &&
    a.label === b.label &&
    (a.title ?? "") === (b.title ?? "") &&
    (a.through ?? "") === (b.through ?? "")
  );
}

/** Fields the thread list needs from a conversation whose messages stay in SQLite. */
export function messageFace(messages: readonly Message[], subject = ""): MessageFace {
  const last = messages.at(-1);
  let scheduledAt: string | undefined;
  let hasDraft = false;
  let hasScheduled = false;
  let attachmentCount = 0;
  for (const message of messages) {
    // The invite card replaces its .ics, so the row does not count it as a file.
    attachmentCount += message.invite ? message.attachments.filter((file) => !isCalendarFile(file)).length : message.attachments.length;
    if (message.isDraft) hasDraft = true;
    if (message.scheduledAt || message.scheduleId) {
      hasScheduled = true;
      if (message.scheduledAt && (!scheduledAt || message.scheduledAt < scheduledAt)) scheduledAt = message.scheduledAt;
    }
  }
  const text = listPreviewText(messages);
  const preview = text.length <= PREVIEW_CHARS ? text : `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…`;
  return {
    preview,
    messageCount: messages.length,
    attachmentCount,
    lastFrom: last?.from ?? "",
    hasDraft,
    hasScheduled,
    scheduledAt,
    invite: conversationInviteFace(messages),
    esign: conversationEsignFace(messages, subject),
  };
}

/**
 * The thread-only invite face, keeping what the sync worker already folded in for the same event
 * (the user's answer, a cancel seen in another thread) so a re-stamp does not flicker the chip.
 */
function carriedInvite(prev: ConversationInvite | undefined, next: ConversationInvite | undefined): ConversationInvite | undefined {
  if (!next || !prev || prev.uid !== next.uid) return next;
  let out = next;
  if (prev.rsvp && !next.rsvp && next.state !== "reply") out = { ...out, rsvp: prev.rsvp };
  if (prev.state === "canceled" && next.state !== "canceled" && next.state !== "reply") out = { ...out, state: "canceled" };
  else if (prev.state === "updated" && next.state === "request") out = { ...out, state: "updated", title: prev.title, startMs: prev.startMs, endMs: prev.endMs };
  return out;
}

/** Same conversation object when the face is already current. */
export function withMessageFace<T extends Conversation>(conversation: T, messages: readonly Message[]): T {
  const face = messageFace(messages, conversation.subject);
  const invite = carriedInvite(conversation.invite, face.invite);
  // A snippet sync must not wipe a count that was built from the full mail.
  const esign = face.esign ?? (messages.some((message) => message.isPartial) ? conversation.esign : undefined);
  if (
    (conversation.preview ?? "") === face.preview &&
    conversation.messageCount === face.messageCount &&
    conversation.attachmentCount === face.attachmentCount &&
    (conversation.lastFrom ?? "") === face.lastFrom &&
    Boolean(conversation.hasDraft) === face.hasDraft &&
    Boolean(conversation.hasScheduled) === face.hasScheduled &&
    (conversation.scheduledAt ?? "") === (face.scheduledAt ?? "") &&
    sameInviteFace(conversation.invite, invite) &&
    sameEsign(conversation.esign, esign)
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
    invite,
    esign,
  };
}
