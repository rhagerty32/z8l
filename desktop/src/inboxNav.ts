import type { InboxSortMode, Nav } from "./types";

export function defaultInboxNav(mode: InboxSortMode): Nav {
  return mode === "z8l" ? { kind: "z8l", bucket: "imbox" } : { kind: "tab", tab: "primary" };
}

export function sameNav(a: Nav, b: Nav): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "tab" && b.kind === "tab") return a.tab === b.tab;
  if (a.kind === "z8l" && b.kind === "z8l") return a.bucket === b.bucket;
  if (a.kind === "mailbox" && b.kind === "mailbox") return a.mailbox === b.mailbox;
  if (a.kind === "label" && b.kind === "label") return a.id === b.id;
  return true;
}

/** Clicking Unread or Waiting again returns to the normal inbox. */
export function toggleFilterNav(current: Nav, next: Nav, mode: InboxSortMode): Nav {
  return sameNav(current, next) ? defaultInboxNav(mode) : next;
}
