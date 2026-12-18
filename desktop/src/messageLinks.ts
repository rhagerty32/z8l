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

type LinkHost = { closest?: (selector: string) => { getAttribute(name: string): string | null } | null; parentElement?: LinkHost | null };

/** The element under the pointer. A click on the button label is a text node, not the link. */
function linkHost(target: EventTarget | null): LinkHost | null {
  const node = target as (LinkHost & { nodeType?: number }) | null;
  if (!node || node.nodeType == null) return null;
  if (node.nodeType === 1) return node;
  if (node.nodeType === 3) return node.parentElement ?? null;
  return null;
}

/** The mailto address on the clicked link, if the click landed on one. */
export function emailFromLinkClick(target: EventTarget | null): string | null {
  const host = linkHost(target);
  const link = host?.closest?.("a");
  if (!link) return null;
  return emailFromMailto(link.getAttribute("href"));
}

/** Subject and body from a mailto link, for a review button that should open a reply. */
export function mailtoFields(href: string | null | undefined): { to: string; subject: string; body: string } | null {
  const to = emailFromMailto(href);
  if (!to || !href) return null;
  const query = href.indexOf("?");
  if (query < 0) return { to, subject: "", body: "" };
  const params = new URLSearchParams(href.slice(query + 1).replaceAll("+", " "));
  return { to, subject: params.get("subject") ?? "", body: params.get("body") ?? "" };
}

/** The mailto fields on the clicked link. */
export function mailtoFromLinkClick(target: EventTarget | null): { to: string; subject: string; body: string } | null {
  const host = linkHost(target);
  const link = host?.closest?.("a");
  if (!link) return null;
  return mailtoFields(link.getAttribute("href"));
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
