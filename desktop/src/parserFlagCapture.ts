import { editorPlainText } from "./editorSettings.ts";
import {
  forwardedNotesForMessage,
  messageBubbleHtml,
  messageBubblePlain,
  messageForwardSource,
  parseForwardedSent,
  type ForwardedNote,
  type MessageBodyHints,
} from "./emailHtml.ts";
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
  /** True when this flag covers extracted forwarded letter(s). */
  forwarded?: boolean;
  /** Which extracted letter was flagged. Absent when the wrapping message was flagged. */
  forwardedIndex?: number;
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

function joinHtmlParts(...parts: Array<string | null | undefined>): string | null {
  const joined = parts
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join("\n");
  return joined || null;
}

function forwardedNoteHtml(message: Message): string | null {
  return joinHtmlParts(...forwardedNotesForMessage(message).map((note) => note.html));
}

function forwardedSentAt(sent: string, fallback: string): string {
  const time = parseForwardedSent(sent);
  return Number.isNaN(time) ? fallback : new Date(time).toISOString();
}

/**
 * Freeze the message as the bubble rendered it. Bodies are culled after 7 days,
 * so this must run at the moment the user flags, not when they hit Submit.
 *
 * A wrapping Fwd: bubble peels the forwarded letter into its own row, so this
 * also stores that extracted HTML in `parsed_html` — otherwise a flag on the
 * message as a whole would omit the content the user actually saw.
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
  const forwardedHtml = forwardedNoteHtml(message);
  const combinedHtml = forwardedHtml ? joinHtmlParts(parsedHtml, forwardedHtml) : parsedHtml || null;
  return {
    gmail_message_id: message.gmailMessageID ?? null,
    rfc_message_id: message.rfcMessageID ?? null,
    sender_domain: senderDomainFrom(message.from),
    subject: input.subject?.trim() ? input.subject.trim() : null,
    raw_html: message.rawHtmlBody ?? null,
    plain_text: message.body ?? null,
    quoted_body: message.quotedBody ?? null,
    signature_body: message.signatureBody ?? null,
    parsed_html: combinedHtml,
    parsed_meta: {
      isRichLayout: input.isRichLayout,
      plainFallback: !combinedHtml && Boolean(parsedPlain),
      from: message.from,
      fromName: message.fromName ?? null,
      listId: message.listId ?? null,
      unsubscribe: message.unsubscribe ?? null,
      sentAt: message.sentAt,
      threadId: message.conversationID,
      hasSmartCard: input.hasSmartCard,
      hasInvite: input.hasInvite,
      ...(forwardedHtml ? { forwarded: true } : {}),
    },
    hints: { ...hints },
  };
}

/**
 * Freeze one separately rendered forwarded letter. `raw_html` is the wrapping
 * message so a nightly pass can re-run the forward splitter; `parsed_html` is
 * the letter as the forwarded bubble showed it.
 */
export function captureForwardedParserFlagSnapshot(input: {
  source: Message;
  note: ForwardedNote;
  noteIndex: number;
  subject?: string | null;
}): ParserFlagSnapshot {
  const { source, note } = input;
  const from = note.email || note.name;
  const parsedHtml = note.html.trim() ? note.html : null;
  const parsedPlain = parsedHtml ? editorPlainText(parsedHtml) : "";
  const hints: MessageBodyHints = { hideSignature: true, senderName: note.name };
  const raw = messageForwardSource(source);
  return {
    gmail_message_id: source.gmailMessageID ?? null,
    rfc_message_id: source.rfcMessageID ?? null,
    sender_domain: senderDomainFrom(from) ?? senderDomainFrom(source.from),
    subject: (note.subject || input.subject || "").trim() || null,
    raw_html: raw || source.rawHtmlBody || null,
    plain_text: parsedPlain || null,
    quoted_body: source.quotedBody ?? null,
    signature_body: source.signatureBody ?? null,
    parsed_html: parsedHtml,
    parsed_meta: {
      isRichLayout: false,
      plainFallback: !parsedHtml && Boolean(parsedPlain),
      from,
      fromName: note.name || null,
      listId: source.listId ?? null,
      unsubscribe: source.unsubscribe ?? null,
      sentAt: forwardedSentAt(note.sent, source.sentAt),
      threadId: source.conversationID,
      hasSmartCard: false,
      hasInvite: false,
      forwarded: true,
      forwardedIndex: input.noteIndex,
    },
    hints,
  };
}
