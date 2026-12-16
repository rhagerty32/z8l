/** A message the list preview can read. The electron copy of this file must stay the same. */
export type PreviewMessage = {
  id: string;
  body: string;
  rfcMessageID?: string;
  reaction?: { emoji?: string; to?: string };
};

const QUOTE_CHARS = 160;

/**
 * Latest list line. A reaction becomes the emoji and the message it points at,
 * the way Messages shows a tapback. The "via Gmail" / "via z8l" notice is dropped.
 */
export function listPreviewText(messages: readonly PreviewMessage[]): string {
  const last = messages.at(-1);
  if (!last) return "";
  const emoji = last.reaction?.emoji;
  if (!emoji) return collapse(last.body);
  const quote = quoteFor(messages, last);
  return quote ? `${emoji} “${quote}”` : emoji;
}

/** Rewrite a stored preview that is still the reaction notice. */
export function presentReactionPreview(preview: string): string {
  const text = collapse(preview);
  const parsed = parseNotice(text);
  if (!parsed) return text;
  return parsed.quote ? `${parsed.emoji} “${parsed.quote}”` : parsed.emoji;
}

export function previewLooksLikeReactionNotice(preview: string): boolean {
  return parseNotice(collapse(preview)) != null;
}

function quoteFor(messages: readonly PreviewMessage[], reaction: PreviewMessage): string {
  const to = reaction.reaction?.to;
  if (to) {
    const target = messages.find((message) => message.id !== reaction.id && message.rfcMessageID === to);
    const text = target ? collapse(stripTags(target.body)) : "";
    if (text && !parseNotice(text)) return clip(text);
  }
  return parseNotice(collapse(reaction.body))?.quote ?? "";
}

function parseNotice(text: string): { emoji: string; quote: string } | null {
  const via = /^(\S{1,16})\s+.{0,120}?\breacted\s+(?:via|with)\s+(?:gmail|z8l)\b\s*([\s\S]*)$/iu.exec(text);
  if (via) {
    const emoji = via[1] ?? "";
    if (!emoji) return null;
    return { emoji, quote: quoteAfterWrote(via[2] ?? "") };
  }
  const named = /^.{0,80}?\breacted\s+(\S{1,16})\s+to\s+[“"]([\s\S]+?)[”"]\s*$/iu.exec(text);
  if (!named) return null;
  const emoji = named[1] ?? "";
  if (!emoji) return null;
  return { emoji, quote: clip(named[2] ?? "") };
}

function quoteAfterWrote(rest: string): string {
  const trimmed = rest.trim();
  if (!trimmed) return "";
  const wrote = /\bwrote:\s*([\s\S]+)/i.exec(trimmed);
  let body = (wrote?.[1] ?? "").trim();
  if (!body) return "";
  const nested = body.search(/\s+On\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d).{0,160}?\bwrote:/i);
  if (nested > 0) body = body.slice(0, nested).trim();
  return clip(body);
}

function clip(text: string): string {
  const one = collapse(text).replace(/^[“"]+|[”"]+$/g, "").trim();
  if (one.length <= QUOTE_CHARS) return one;
  return `${one.slice(0, QUOTE_CHARS - 1).trimEnd()}…`;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function stripTags(value: string): string {
  if (!value.includes("<")) return value;
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}
