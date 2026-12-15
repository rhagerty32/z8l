export type TextSegment = { text: string; href: string | null };

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** The address in a `mailto:` link. Null for any other href. */
export function emailFromMailto(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!/^mailto:/i.test(trimmed)) return null;
  let rest = trimmed.slice("mailto:".length);
  const query = rest.indexOf("?");
  if (query >= 0) rest = rest.slice(0, query);
  let decoded = rest;
  try {
    decoded = decodeURIComponent(rest.replace(/\+/g, "%20"));
  } catch {
    decoded = rest;
  }
  const angle = /<([^>]+)>/.exec(decoded);
  const address = (angle?.[1] ?? decoded.split(",")[0] ?? "").trim();
  if (!EMAIL.test(address)) return null;
  return address.toLowerCase();
}

/** The mailto address on the clicked link, if the click landed on one. */
export function emailFromLinkClick(target: EventTarget | null): string | null {
  const node = target as { nodeType?: number; closest?: (selector: string) => { getAttribute(name: string): string | null } | null } | null;
  if (!node || node.nodeType !== 1 || !node.closest) return null;
  const link = node.closest("a");
  if (!link) return null;
  return emailFromMailto(link.getAttribute("href"));
}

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
