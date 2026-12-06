import { decodeHtmlEntities } from "./htmlEntities.ts";

const FLAG_OPS = new Set(["has", "is", "in"]);

export type HighlightPart = { mark: boolean; value: string };

/** Words and quoted phrases to paint. `is:` / `in:` / `has:` are filters, not text. */
export function searchHighlightTerms(query: string): string[] {
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(query))) {
    const quoted = match[1]?.trim();
    if (quoted) {
      terms.push(quoted);
      continue;
    }
    const bare = match[2];
    if (!bare) continue;
    const op = /^(from|to|subject|label|has|is|in):(.*)$/i.exec(bare);
    if (op) {
      const name = op[1].toLowerCase();
      const value = op[2].replace(/^"|"$/g, "").trim();
      if (!value || FLAG_OPS.has(name)) continue;
      terms.push(value);
      continue;
    }
    terms.push(bare);
  }
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const term of terms) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(term);
  }
  return unique;
}

/** Case-insensitive marks. A longer term wins when two terms start at the same character. */
export function splitHighlight(text: string, terms: readonly string[]): HighlightPart[] {
  if (!text) return [];
  const folded = terms
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length > 0)
    .sort((a, b) => b.length - a.length);
  if (folded.length === 0) return [{ mark: false, value: text }];
  const lower = text.toLowerCase();
  const parts: HighlightPart[] = [];
  let index = 0;
  while (index < text.length) {
    let length = 0;
    for (const term of folded) {
      if (term.length > length && lower.startsWith(term, index)) length = term.length;
    }
    if (length > 0) {
      parts.push({ mark: true, value: text.slice(index, index + length) });
      index += length;
      continue;
    }
    let next = text.length;
    for (const term of folded) {
      const at = lower.indexOf(term, index + 1);
      if (at >= 0 && at < next) next = at;
    }
    parts.push({ mark: false, value: text.slice(index, next) });
    index = next;
  }
  return parts;
}

export function containsHighlight(text: string, terms: readonly string[]): boolean {
  return splitHighlight(text, terms).some((part) => part.mark);
}

/** A short window around the first match, for the list line. */
export function excerptAround(text: string, terms: readonly string[], radius = 48): string {
  if (!text || !containsHighlight(text, terms)) return "";
  const lower = text.toLowerCase();
  const folded = terms
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length > 0)
    .sort((a, b) => b.length - a.length);
  let at = -1;
  let length = 0;
  for (const term of folded) {
    const found = lower.indexOf(term);
    if (found < 0) continue;
    if (at < 0 || found < at || (found === at && term.length > length)) {
      at = found;
      length = term.length;
    }
  }
  if (at < 0) return text;
  if (text.length <= radius * 2 + length) return text;
  let start = Math.max(0, at - radius);
  let end = Math.min(text.length, at + length + radius);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space > start && space < at) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  const slice = text.slice(start, end).trim();
  return `${start > 0 ? "… " : ""}${slice}${end < text.length ? " …" : ""}`;
}

function loosePlain(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/**
 * The one line under the sender. The subject when it matches; otherwise a
 * snippet of the message that contains the words.
 */
export function searchListLine(
  subject: string,
  preview: string,
  messages: { body?: string; htmlBody?: string }[],
  terms: readonly string[],
): string {
  if (terms.length === 0) return subject || preview || "(no subject)";
  if (subject && containsHighlight(subject, terms)) return subject;
  for (const message of [...messages].reverse()) {
    for (const raw of [message.body, message.htmlBody]) {
      if (!raw?.trim()) continue;
      const excerpt = excerptAround(loosePlain(raw), terms);
      if (excerpt) return excerpt;
    }
  }
  if (preview && containsHighlight(preview, terms)) return preview;
  return subject || preview || "(no subject)";
}
