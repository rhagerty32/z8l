/**
 * A Gmail draft needs real user content. Signatures, empty HTML, and whitespace do not count.
 * To, Cc, Bcc, and Subject alone also do not count: opening compose must not create a blank draft.
 */

export const BLANK_GMAIL_DRAFT_ERROR = "Refusing to save a blank Gmail draft.";

/** Built-in iPhone signature. The Mac library may be empty, so emptiness checks always ignore these forms. */
export const BUILTIN_BLANK_SIGNATURES = [
  "Sent from z8l on iPhone",
  "— Sent from z8l on iPhone",
  "—\nSent from z8l on iPhone",
  "- Sent from z8l on iPhone",
  "– Sent from z8l on iPhone",
] as const;

const SIGNATURE_OPEN =
  /<(div|span|table|section|p)\b[^>]*(?:\bid\s*=\s*["']?z8l-signature\b|class\s*=\s*["'][^"']*\b(?:gmail_signature|moz-signature|apple-mail-signature)\b|data-smartmail\s*=\s*["']gmail_signature["'])[^>]*>/i;

export function isBlankGmailDraftError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes(BLANK_GMAIL_DRAFT_ERROR);
}

/** True when the body still has writing or a pasted image after signatures are removed. */
export function draftHasUserContent(html: string, signatures: readonly string[] = []): boolean {
  if (!html) return false;
  const stripped = stripSignatureMarkup(html);
  if (/<img\b/i.test(stripped)) return true;
  return remainingUserText(htmlToPlain(stripped), signatures).length > 0;
}

export function replyDraftShouldSync(
  html: string,
  attachmentCount: number,
  signatures: readonly string[] = [],
): boolean {
  return attachmentCount > 0 || draftHasUserContent(html, signatures);
}

export function composeDraftShouldSync(
  draft: { body?: string; attachments?: readonly unknown[] | null; to?: string; subject?: string },
  signatures: readonly string[] = [],
): boolean {
  return (draft.attachments?.length ?? 0) > 0 || draftHasUserContent(draft.body ?? "", signatures);
}

export function gmailDraftPayloadHasUserContent(
  input: { text?: string; html?: string; attachments?: readonly unknown[] | null },
  signatures: readonly string[] = [],
): boolean {
  if ((input.attachments?.length ?? 0) > 0) return true;
  if (draftHasUserContent(input.html ?? "", signatures)) return true;
  return draftHasUserContent(input.text ?? "", signatures);
}

export function stripSignatureMarkup(html: string): string {
  let out = html.replace(/<span\b[^>]*gmail_signature_prefix[^>]*>[\s\S]*?<\/span>/gi, "");
  for (;;) {
    const match = SIGNATURE_OPEN.exec(out);
    if (!match || match.index == null) break;
    const tag = match[1]!.toLowerCase();
    const start = match.index;
    const end = matchingClose(out, start, tag);
    out = end < 0 ? out.slice(0, start) : out.slice(0, start) + out.slice(end);
  }
  return out;
}

function matchingClose(html: string, openAt: number, tag: string): number {
  const open = new RegExp(`<${tag}\\b[^>]*>`, "ig");
  const close = new RegExp(`</${tag}\\s*>`, "ig");
  open.lastIndex = openAt;
  const first = open.exec(html);
  if (!first) return -1;
  let depth = 1;
  let cursor = first.index + first[0].length;
  while (depth > 0 && cursor < html.length) {
    open.lastIndex = cursor;
    close.lastIndex = cursor;
    const nextOpen = open.exec(html);
    const nextClose = close.exec(html);
    if (!nextClose) return -1;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
      continue;
    }
    depth -= 1;
    cursor = nextClose.index + nextClose[0].length;
    if (depth === 0) return cursor;
  }
  return -1;
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(?:p|div|tr|li|h[1-6]|blockquote|table)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|\u00a0/gi, " ")
    .replace(/&middot;/gi, "·")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function remainingUserText(plain: string, signatures: readonly string[]): string {
  let text = normalize(plain);
  const needles = [...signatures, ...BUILTIN_BLANK_SIGNATURES]
    .map((item) => normalize(htmlToPlain(item)))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const needle of needles) {
    if (!needle) continue;
    if (text === needle) return "";
    if (text.endsWith(needle)) text = normalize(text.slice(0, text.length - needle.length));
    if (text.startsWith(needle)) text = normalize(text.slice(needle.length));
  }
  if (/^[-—–\s]*$/.test(text)) return "";
  const withoutLead = text.replace(/^[-—–]{1,2}\s+/, "").trim();
  if (!withoutLead) return "";
  for (const needle of needles) {
    if (withoutLead === needle) return "";
  }
  return text;
}

function normalize(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}
