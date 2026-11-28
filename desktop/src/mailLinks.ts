import type { Conversation, Message } from "./types";

/**
 * Gmail web links for a thread or one message. Pure helpers, no app imports, so they run under node --test.
 *
 * A thread link uses Gmail's own thread id, which only resolves inside the signed-in mailbox (here: the
 * account at /u/0). A message link searches by the RFC 5322 Message-ID, so it finds the same message in
 * any mailbox that received it: it opens for anyone on the thread.
 */

export const GMAIL_WEB = "https://mail.google.com/mail/u/0/";

/** Shown next to the copy actions. */
export const THREAD_LINK_NOTE = "Thread links only open when signed in to this Gmail account.";
export const MESSAGE_LINK_NOTE = "Message links open for anyone on the thread.";

/** Gmail thread ids are hex strings. Refuse anything else rather than build a link that breaks the hash route. */
const THREAD_ID = /^[0-9A-Za-z_-]{1,64}$/;

/** `encodeURIComponent` leaves `! ' ( ) *` alone. Encode them too so the link survives Markdown and chat autolinkers. */
function encodeStrict(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function threadLink(gmailThreadID: string | undefined | null): string | null {
  const id = gmailThreadID?.trim();
  if (!id || !THREAD_ID.test(id)) return null;
  return `${GMAIL_WEB}#all/${id}`;
}

/** Message-ID without angle brackets or surrounding whitespace. `undefined` when nothing usable is left. */
export function cleanMessageID(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const id = raw.trim().replace(/^<+|>+$/g, "").trim();
  if (!id || /[\s<>]/.test(id)) return null;
  return id;
}

export function messageLink(rfcMessageID: string | undefined | null): string | null {
  const id = cleanMessageID(rfcMessageID);
  if (!id) return null;
  return `${GMAIL_WEB}#search/rfc822msgid:${encodeStrict(id)}`;
}

/** The message a thread-level "copy message link" points at: the newest one that is not a draft. */
export function latestLinkableMessage(messages: Message[]): Message | null {
  let best: Message | null = null;
  for (const message of messages) {
    if (message.isDraft || message.scheduledAt) continue;
    if (!best || Date.parse(message.sentAt) >= Date.parse(best.sentAt)) best = message;
  }
  return best;
}

export function canCopyThreadLink(conversation: Pick<Conversation, "gmailThreadID" | "forkParentID"> | undefined): boolean {
  return Boolean(conversation && !conversation.forkParentID && threadLink(conversation.gmailThreadID));
}
