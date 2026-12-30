/** Build Gmail-format quoted thread history for outgoing replies. */

import { outgoingPlainText } from "./editorSettings.ts";
import { htmlToText, looksLikeHtml, splitHtmlQuote, splitPlainQuote } from "./emailPeel.ts";
import type { Message, Person } from "./types.ts";

const MAX_QUOTE_MESSAGES = 40;
const MAX_QUOTE_CHARS = 180_000;
const QUOTE_STYLE = "margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex";
const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "FORM",
  "LINK",
  "META",
  "BASE",
  "TEMPLATE",
]);

export type ReplyQuotePerson = Pick<Person, "name">;

export type OutgoingReplyBodies = {
  text: string;
  html?: string;
};

export type ReplyQuoteInput = {
  signed: string;
  messages: Message[];
  people?: Record<string, ReplyQuotePerson>;
  queuedIDs?: Iterable<string>;
};

/** True when the draft already holds a manual `/quote` or a Gmail quote block. */
export function replyAlreadyHasQuote(html: string): boolean {
  return /slash-quote|gmail_quote|gmail_attr/i.test(html);
}

/** Prior sent messages that belong in quoted reply history. */
export function priorQuoteMessages(messages: Message[], queuedIDs: Iterable<string> = []): Message[] {
  const queued = queuedIDs instanceof Set ? queuedIDs : new Set(queuedIDs);
  return messages
    .filter((message) => isQuotableMessage(message, queued))
    .slice()
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || 0);
}

/**
 * MIME bodies for a reply. The signed draft stays unchanged for the local bubble.
 * Quoted history is appended only on the returned text and html.
 */
export function outgoingReplyBodies(input: ReplyQuoteInput): OutgoingReplyBodies {
  const signed = input.signed;
  const text = signedPlain(signed);
  const html = looksLikeHtml(signed) ? signed : undefined;
  if (replyAlreadyHasQuote(signed)) return { text, html };
  const quote = buildReplyQuote(input.messages, input.people ?? {}, input.queuedIDs ?? []);
  if (!quote) return { text, html };
  return {
    text: `${text}\n\n${quote.text}`,
    html: `${html ?? plainSignedHtml(signed)}${quote.html}`,
  };
}

export function buildReplyQuote(
  messages: Message[],
  people: Record<string, ReplyQuotePerson> = {},
  queuedIDs: Iterable<string> = [],
): { html: string; text: string } | null {
  const prior = priorQuoteMessages(messages, queuedIDs);
  if (prior.length === 0) return null;
  const kept = capQuoteMessages(prior, people);
  if (kept.length === 0) return null;
  return {
    html: `<br>${nestHtmlQuote(kept, people)}`,
    text: nestPlainQuote(kept, people),
  };
}

function isQuotableMessage(message: Message, queued: Set<string>): boolean {
  if (message.isDraft || message.scheduledAt) return false;
  if (queued.has(message.id)) return false;
  if (message.reaction?.emoji) return false;
  const body = (message.htmlBody || message.rawHtmlBody || message.body || "").trim();
  return body.length > 0;
}

function capQuoteMessages(messages: Message[], people: Record<string, ReplyQuotePerson>): Message[] {
  let kept = messages.length > MAX_QUOTE_MESSAGES ? messages.slice(-MAX_QUOTE_MESSAGES) : messages.slice();
  while (kept.length > 1) {
    const html = nestHtmlQuote(kept, people);
    const text = nestPlainQuote(kept, people);
    if (html.length + text.length <= MAX_QUOTE_CHARS) break;
    kept = kept.slice(1);
  }
  return kept;
}

function nestHtmlQuote(messages: Message[], people: Record<string, ReplyQuotePerson>): string {
  let inner = "";
  for (const message of messages) {
    const block = htmlQuoteBlock(message, people, inner);
    inner = block;
  }
  return inner;
}

function htmlQuoteBlock(message: Message, people: Record<string, ReplyQuotePerson>, nested: string): string {
  const attr = htmlAttribution(message, people);
  const body = visibleHtmlBody(message);
  const nestedHtml = nested ? `<br>${nested}` : "";
  return (
    `<div class="gmail_quote">` +
    `<div dir="ltr" class="gmail_attr">${attr}<br></div>` +
    `<blockquote class="gmail_quote" style="${QUOTE_STYLE}">${body}${nestedHtml}</blockquote>` +
    `</div>`
  );
}

function nestPlainQuote(messages: Message[], people: Record<string, ReplyQuotePerson>): string {
  let inner = "";
  for (const message of messages) {
    const header = plainAttribution(message, people);
    const body = quotePlainLines(visiblePlainBody(message));
    inner = inner ? `${header}\n${body}\n>\n${quotePlainLines(inner)}` : `${header}\n${body}`;
  }
  return inner;
}

function htmlAttribution(message: Message, people: Record<string, ReplyQuotePerson>): string {
  const { date, name, email } = quoteIdentity(message, people);
  const safeEmail = escapeHtml(email);
  return `On ${escapeHtml(date)}, ${escapeHtml(name)} &lt;<a href="mailto:${safeEmail}">${safeEmail}</a>&gt; wrote:`;
}

function plainAttribution(message: Message, people: Record<string, ReplyQuotePerson>): string {
  const { date, name, email } = quoteIdentity(message, people);
  return `On ${date}, ${name} <${email}> wrote:`;
}

function quoteIdentity(
  message: Message,
  people: Record<string, ReplyQuotePerson>,
): { date: string; name: string; email: string } {
  const email = message.from.trim();
  const person = people[email.toLowerCase()];
  const name = (person?.name || message.fromName || email).trim() || email;
  return { date: gmailQuoteDate(message.sentAt), name, email };
}

export function gmailQuoteDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const weekday = date.toLocaleString("en-US", { weekday: "short" });
  const month = date.toLocaleString("en-US", { month: "short" });
  const day = date.getDate();
  const year = date.getFullYear();
  let hour = date.getHours();
  const minute = String(date.getMinutes()).padStart(2, "0");
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  return `${weekday}, ${month} ${day}, ${year} at ${hour}:${minute} ${suffix}`;
}

function visibleHtmlBody(message: Message): string {
  const raw = message.htmlBody?.trim() || message.rawHtmlBody?.trim() || "";
  if (raw && looksLikeHtml(raw)) {
    const split = splitHtmlQuote(raw);
    const visible = (split.quoted ? split.visible : raw).trim();
    const safe = sanitizeQuoteHtml(visible);
    if (safe) return safe;
  }
  return escapeHtml(visiblePlainBody(message)).replaceAll("\n", "<br>");
}

function visiblePlainBody(message: Message): string {
  const html = message.htmlBody?.trim() || "";
  if (html && looksLikeHtml(html)) {
    const split = splitHtmlQuote(html);
    const visible = split.quoted ? split.visible : html;
    const text = htmlToText(visible).trim();
    if (text) return stripPlainQuotes(text);
  }
  return stripPlainQuotes(message.body ?? "");
}

function stripPlainQuotes(text: string): string {
  const split = splitPlainQuote(text);
  return (split.quoted ? split.visible : text).trim();
}

function sanitizeQuoteHtml(html: string): string {
  if (typeof DOMParser === "undefined") {
    return escapeHtml(htmlToText(html)).replaceAll("\n", "<br>");
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const tag of DROP_TAGS) {
    for (const node of [...doc.querySelectorAll(tag.toLowerCase())]) node.remove();
  }
  for (const el of [...doc.body.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith("on") || ((name === "href" || name === "src") && /^javascript:/i.test(value))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return doc.body.innerHTML.trim();
}

function quotePlainLines(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.startsWith(">") ? `>${line}` : line.length ? `> ${line}` : ">"))
    .join("\n");
}

function signedPlain(signed: string): string {
  if (typeof DOMParser !== "undefined") return outgoingPlainText(signed);
  const text = looksLikeHtml(signed) ? htmlToText(signed) : signed;
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function plainSignedHtml(signed: string): string {
  return `<div dir="ltr">${escapeHtml(signed).replaceAll("\n", "<br>")}</div>`;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
