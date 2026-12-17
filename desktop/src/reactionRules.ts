import type { Message } from "./types";

/**
 * Gmail's limits on emoji reactions.
 * Developers: https://developers.google.com/workspace/gmail/reactions/format ("Limits")
 * Help: https://support.google.com/mail/answer/14080429 ("Unable to send emoji reactions")
 */
export const REACTION_RECIPIENT_LIMIT = 20;
export const REACTIONS_PER_USER_LIMIT = 20;

export type ReactionViewer = {
  selfEmails: readonly string[];
};

export type ReactionBlock =
  | "reaction-email"
  | "draft"
  | "no-message-id"
  | "mailing-list"
  | "too-many-recipients"
  | "bcc"
  | "alias"
  | "custom-reply-to"
  | "too-many-reactions"
  | "already-reacted";

export const REACTION_BLOCK_COPY: Record<ReactionBlock, string> = {
  "reaction-email": "You can't react to a reaction.",
  draft: "You can't react to a draft.",
  "no-message-id": "This message has no Message-ID, so a reaction can't point at it.",
  "mailing-list": "Gmail doesn't allow reactions on mailing-list messages.",
  "too-many-recipients": "Gmail doesn't allow reactions on messages sent to more than 20 people.",
  bcc: "Gmail doesn't allow reactions when you're in Bcc.",
  alias: "Gmail doesn't allow reactions on mail sent from an alias.",
  "custom-reply-to": "Gmail doesn't allow reactions when the sender set a different Reply-To.",
  "too-many-reactions": "Gmail allows up to 20 reactions from you on one message.",
  "already-reacted": "You already reacted with this emoji.",
};

const lower = (value: string) => value.trim().toLowerCase();

export function isSelf(email: string, viewer: ReactionViewer): boolean {
  const key = lower(email);
  return viewer.selfEmails.some((self) => lower(self) === key);
}

/** A reaction email that points at a message in the same thread. */
export function isHiddenReaction(message: Message, thread: readonly Message[]): boolean {
  const to = message.reaction?.emoji ? message.reaction.to : undefined;
  if (!to) return false;
  return thread.some(
    (other) => other.id !== message.id && Boolean(other.rfcMessageID) && other.rfcMessageID === to && !other.reaction?.emoji,
  );
}

export function visibleThreadMessages(thread: readonly Message[]): Message[] {
  const hasSent = thread.some((message) => !message.isDraft && !message.reaction?.emoji);
  return thread.filter((message) => {
    if (isHiddenReaction(message, thread)) return false;
    // A reply draft lives in the composer. The thread above it stays the messages already sent.
    if (hasSent && message.isDraft && !message.scheduledAt) return false;
    return true;
  });
}

/** Messages the thread pane draws. An unsent draft stays in the composer, even when it is the only message. */
export function shownThreadMessages(thread: readonly Message[]): Message[] {
  return visibleThreadMessages(thread).filter((message) => !(message.isDraft && !message.scheduledAt));
}

/** Reactions in the thread that point at this message, oldest first. */
export function reactionEmailsFor(message: Message, thread: readonly Message[]): Message[] {
  const id = message.rfcMessageID;
  if (!id || message.reaction?.emoji) return [];
  return thread.filter((other) => other.reaction?.emoji && other.reaction.to === id && other.id !== message.id);
}

/**
 * Why you can't react to this message, or null when you can. `emoji` narrows it to one emoji, so a
 * second reaction with the same emoji is refused the way Gmail refuses it.
 */
export function reactionBlockFor(
  message: Message,
  thread: readonly Message[],
  viewer: ReactionViewer,
  emoji?: string,
): ReactionBlock | null {
  if (message.reaction?.emoji) return "reaction-email";
  if (message.isDraft || message.scheduledAt) return "draft";
  if (!message.rfcMessageID) return "no-message-id";
  const fromSelf = isSelf(message.from, viewer) || Boolean(message.fromSelf);
  const account = viewer.selfEmails[0] ? lower(viewer.selfEmails[0]) : "";
  if (fromSelf && account && lower(message.from) !== account) return "alias";
  if (message.reaction?.list) return "mailing-list";
  if ((message.reaction?.sentTo ?? message.recipientEmails.length) > REACTION_RECIPIENT_LIMIT) return "too-many-recipients";
  const replyTo = (message.replyTo ?? []).map(lower).filter(Boolean);
  if (replyTo.length && !replyTo.includes(lower(message.from))) return "custom-reply-to";
  if (!fromSelf) {
    const addressed = message.recipientEmails.map(lower);
    const inToCc = viewer.selfEmails.some((self) => addressed.includes(lower(self)));
    const inBcc = (message.bccEmails ?? []).some((email) => isSelf(email, viewer));
    if (inBcc || (addressed.length > 0 && !inToCc)) return "bcc";
  }
  const mine = reactionEmailsFor(message, thread).filter((other) => isSelf(other.from, viewer) || other.fromSelf);
  if (mine.length >= REACTIONS_PER_USER_LIMIT) return "too-many-reactions";
  if (emoji && mine.some((other) => other.reaction?.emoji === emoji)) return "already-reacted";
  return null;
}

/** Who a reaction goes to: the message's sender, or its recipients when you wrote it. */
export function reactionRecipients(message: Message, viewer: ReactionViewer): { to: string[]; cc: string[] } {
  const fromSelf = isSelf(message.from, viewer) || Boolean(message.fromSelf);
  // Reply-all, like Gmail's reaction: the sender plus everyone in To and Cc, minus you.
  const all = [...new Set([message.from, ...message.recipientEmails].map(lower))].filter(
    (email) => email.includes("@") && !isSelf(email, viewer),
  );
  if (fromSelf) return { to: all, cc: [] };
  const sender = lower(message.from);
  return { to: [sender], cc: all.filter((email) => email !== sender) };
}
