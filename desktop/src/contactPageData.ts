import { buildContactHistory, type ContactHistory } from "../electron/contactHistory.ts";
import type { Conversation, Message, Person } from "./types";

/**
 * Contact page helpers that live in the renderer: the fallback history fold
 * (UI preview / no bridge), link extraction from what we already know about
 * a person, and the small date/duration labels the stats strip shows.
 */

/** Same fold the main process runs over SQLite, over whatever the renderer has loaded. */
export function contactHistoryFromState(input: {
  email: string;
  selfEmails: string[];
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}): ContactHistory {
  return buildContactHistory({
    email: input.email,
    selfEmails: input.selfEmails,
    conversations: input.conversations,
    messagesByConversation: input.messages,
  });
}

export type ContactLink = {
  kind: "linkedin" | "x" | "website";
  label: string;
  href: string;
};

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:]+$/, "");
}

function linkKind(host: string): ContactLink["kind"] {
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) return "linkedin";
  if (host === "x.com" || host === "twitter.com" || host.endsWith(".twitter.com")) return "x";
  return "website";
}

function linkLabel(kind: ContactLink["kind"], url: URL): string {
  const path = url.pathname.replace(/\/$/, "");
  if (kind === "linkedin") return `linkedin.com${path}`;
  if (kind === "x") return path ? `@${path.replace(/^\//, "")}` : "x.com";
  return `${url.hostname.replace(/^www\./, "")}${path === "/" ? "" : path}`;
}

/**
 * Links we already know: websites from the contact record/overrides first,
 * then LinkedIn/X/website URLs found in the detected signature text.
 * Deduped by href, social profiles ahead of plain websites.
 */
export function contactLinks(person: Person): ContactLink[] {
  const found = new Map<string, ContactLink>();
  const add = (raw: string) => {
    const href = cleanUrl(raw.trim());
    if (!href) return;
    const withScheme = href.includes("://") ? href : `https://${href}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      return;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    const kind = linkKind(url.hostname.toLowerCase());
    const key = `${url.hostname.toLowerCase()}${url.pathname.replace(/\/$/, "")}`;
    if (!found.has(key)) found.set(key, { kind, label: linkLabel(kind, url), href: withScheme });
  };
  for (const website of [person.website, ...(person.extraWebsites ?? [])]) {
    if (website) add(website);
  }
  for (const match of person.signatureText?.match(URL_RE) ?? []) add(match);
  const rank = { linkedin: 0, x: 1, website: 2 } as const;
  return [...found.values()].sort((a, b) => rank[a.kind] - rank[b.kind]).slice(0, 6);
}

/** "Mar 2025" for the first-contact stat. */
export function monthYearLabel(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

/** "Today", "2d ago", "Nov 21", "Nov 21, 2025" — thread row and last-emailed labels. */
export function relativeDayLabel(iso: string | null, now = new Date()): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** "~4 hrs", "~25 min", "~2 days" for the typical-reply stat. */
export function typicalReplyLabel(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  if (hours < 1) return `~${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `~${Math.round(hours)} ${Math.round(hours) === 1 ? "hr" : "hrs"}`;
  return `~${Math.round(hours / 24)} days`;
}
