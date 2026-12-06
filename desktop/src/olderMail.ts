import type { InboxTab, Mailbox, Nav } from "./types.ts";

/** What the sidebar is showing, when that view is a Gmail list we can page. */
export type LoadOlderRequest =
  | { kind: "mailbox"; mailbox: Mailbox }
  | { kind: "tab"; tab: InboxTab }
  | { kind: "z8l" }
  | { kind: "unread" }
  | { kind: "label"; id: string }
  | { kind: "search"; query: string };

export type LoadOlderResult = { added: number; exhausted: boolean };

/**
 * Waiting, snoozed, and scheduled are local. A Gmail search pages while that
 * search is still open and Gmail has another page.
 */
export function loadOlderRequest(
  nav: Nav,
  searchQuery: string,
  remote: { query: string; exhausted: boolean } | null,
): LoadOlderRequest | null {
  const query = searchQuery.trim();
  if (query) {
    if (remote && remote.query === query && !remote.exhausted) return { kind: "search", query };
    return null;
  }
  switch (nav.kind) {
    case "mailbox":
      return { kind: "mailbox", mailbox: nav.mailbox };
    case "tab":
      return { kind: "tab", tab: nav.tab };
    case "z8l":
      return { kind: "z8l" };
    case "unread":
      return { kind: "unread" };
    case "label":
      return { kind: "label", id: nav.id };
    default:
      return null;
  }
}
