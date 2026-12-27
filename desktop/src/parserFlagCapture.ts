import { messageBubbleHtml, messageBubblePlain, type MessageBodyHints } from "./emailHtml";
import type { Message } from "./types";

export const PARSER_FLAG_CATEGORIES = ["html", "quote", "signature", "layout", "smart_card", "other"] as const;
export type ParserFlagCategory = (typeof PARSER_FLAG_CATEGORIES)[number];

export const PARSER_FLAG_CATEGORY_LABELS: Record<ParserFlagCategory, string> = {
  html: "HTML / formatting",
  quote: "Quoted reply",
  signature: "Signature",
  layout: "Layout / card",
  smart_card: "Smart card / chips",
  other: "Other",
};

export type ParserFlagParsedMeta = {
  isRichLayout: boolean;
  plainFallback: boolean;
  from: string;
  fromName: string | null;
  listId: string | null;
  unsubscribe: Message["unsubscribe"] | null;
  sentAt: string;
  threadId: string;
  hasSmartCard: boolean;
  hasInvite: boolean;
};

export type ParserFlagSnapshot = {
  gmail_message_id: string | null;
  rfc_message_id: string | null;
  sender_domain: string | null;
  subject: string | null;
  raw_html: string | null;
  plain_text: string | null;
  quoted_body: string | null;
  signature_body: string | null;
  parsed_html: string | null;
  parsed_meta: ParserFlagParsedMeta;
  hints: MessageBodyHints;
};

/** Host of a From address (`Name <a@b.com>` or `a@b.com`). Null when there isn't one. */
export function senderDomainFrom(from: string | null | undefined): string | null {
  const raw = (from ?? "").trim();
  if (!raw) return null;
  const angle = /<([^>]+)>/.exec(raw);
  const email = (angle?.[1] ?? raw).trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  const domain = email.slice(at + 1).replace(/\.+$/, "");
  if (!domain.includes(".") || /\s/.test(domain)) return null;
  return domain;
}

/**
 * Freeze the message as the bubble rendered it. Bodies are culled after 7 days,
 * so this must run at the moment the user flags, not when they hit Submit.
 */
export function captureParserFlagSnapshot(input: {
  message: Message;
  /** The object passed to `messageBubbleHtml` for this bubble. */
  bubbleMessage: Message;
  subject?: string | null;
  hints: MessageBodyHints;
  isRichLayout: boolean;
  hasSmartCard: boolean;
  hasInvite: boolean;
}): ParserFlagSnapshot {
  const { message, bubbleMessage, hints } = input;
  const parsedHtml = input.isRichLayout
    ? (input.message.rawHtmlBody?.trim() || input.message.htmlBody?.trim() || messageBubbleHtml(bubbleMessage, hints))
    : messageBubbleHtml(bubbleMessage, hints);
  const parsedPlain = messageBubblePlain(bubbleMessage, hints);
  return {
    gmail_message_id: message.gmailMessageID ?? null,
    rfc_message_id: message.rfcMessageID ?? null,
    sender_domain: senderDomainFrom(message.from),
    subject: input.subject?.trim() ? input.subject.trim() : null,
    raw_html: message.rawHtmlBody ?? null,
    plain_text: message.body ?? null,
    quoted_body: message.quotedBody ?? null,
    signature_body: message.signatureBody ?? null,
    parsed_html: parsedHtml || null,
    parsed_meta: {
      isRichLayout: input.isRichLayout,
      plainFallback: !parsedHtml && Boolean(parsedPlain),
      from: message.from,
      fromName: message.fromName ?? null,
      listId: message.listId ?? null,
      unsubscribe: message.unsubscribe ?? null,
      sentAt: message.sentAt,
      threadId: message.conversationID,
      hasSmartCard: input.hasSmartCard,
      hasInvite: input.hasInvite,
    },
    hints: { ...hints },
  };
}
