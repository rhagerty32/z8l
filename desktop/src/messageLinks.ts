export type TextSegment = { text: string; href: string | null };

const URL_RE = /(?:https?:\/\/|mailto:)[^\s<>"']+/gi;
const TRAILING = /[),.;:!?]+$/;

/** Split plain message text into words and tabbable links. */
export function linkSegments(text: string): TextSegment[] {
  const out: TextSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    if (start < cursor) continue;
    const raw = match[0] ?? "";
    const value = raw.replace(TRAILING, "");
    if (!value || value === "mailto:" || value === "http://" || value === "https://") continue;
    if (start > cursor) out.push({ text: text.slice(cursor, start), href: null });
    out.push({ text: value, href: value });
    cursor = start + value.length;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), href: null });
  if (out.length === 0) out.push({ text, href: null });
  return out;
}
