import { getBinding, normalizeShortcutKey, shortcutKeyParts, type ShortcutBinding, type ShortcutId } from "./shortcuts.ts";
import type { InboxSortMode, Nav } from "./types.ts";

export type GoTargetId =
  | "inbox"
  | "unread"
  | "waiting"
  | "feed"
  | "paper"
  | "sent"
  | "drafts"
  | "archive"
  | "spam"
  | "trash"
  | "snoozed"
  | "scheduled"
  | "settings";

export type GoTarget = {
  id: GoTargetId;
  /** Second key, already normalized. Read from the keymap, so a rebind shows up here. Empty when unbound. */
  readonly key: string;
  /** The keymap action that holds the second key. */
  keyAction: ShortcutId;
  shortcut: ShortcutId | null;
  requires?: "waiting" | "sent";
};

/** Second keys for G, then a key. Sent is listed only while that mailbox is on. */
export const GO_TARGETS: GoTarget[] = [
  { id: "inbox", get key() { return getBinding("goKeyInbox").key; }, keyAction: "goKeyInbox", shortcut: "navPrimary" },
  { id: "unread", get key() { return getBinding("goKeyUnread").key; }, keyAction: "goKeyUnread", shortcut: "navUnread" },
  { id: "waiting", get key() { return getBinding("goKeyWaiting").key; }, keyAction: "goKeyWaiting", shortcut: "navWaiting", requires: "waiting" },
  { id: "feed", get key() { return getBinding("goKeyFeed").key; }, keyAction: "goKeyFeed", shortcut: "navSocial" },
  { id: "paper", get key() { return getBinding("goKeyPaper").key; }, keyAction: "goKeyPaper", shortcut: "navUpdates" },
  { id: "sent", get key() { return getBinding("goKeySent").key; }, keyAction: "goKeySent", shortcut: "goSent", requires: "sent" },
  { id: "drafts", get key() { return getBinding("goKeyDrafts").key; }, keyAction: "goKeyDrafts", shortcut: "navDrafts" },
  { id: "archive", get key() { return getBinding("goKeyArchive").key; }, keyAction: "goKeyArchive", shortcut: "navArchive" },
  { id: "spam", get key() { return getBinding("goKeySpam").key; }, keyAction: "goKeySpam", shortcut: "navSpam" },
  { id: "trash", get key() { return getBinding("goKeyTrash").key; }, keyAction: "goKeyTrash", shortcut: "navTrash" },
  { id: "snoozed", get key() { return getBinding("goKeySnoozed").key; }, keyAction: "goKeySnoozed", shortcut: "goSnoozed" },
  { id: "scheduled", get key() { return getBinding("goKeyScheduled").key; }, keyAction: "goKeyScheduled", shortcut: "goScheduled" },
  { id: "settings", get key() { return getBinding("goKeySettings").key; }, keyAction: "goKeySettings", shortcut: "openSettings" },
];

const FALLBACK_LABEL: Record<GoTargetId, string> = {
  inbox: "Inbox",
  unread: "Unread",
  waiting: "Waiting",
  feed: "Feed",
  paper: "Paper Trail",
  sent: "Sent",
  drafts: "Drafts",
  archive: "Archive",
  spam: "Spam",
  trash: "Trash",
  snoozed: "Snoozed",
  scheduled: "Scheduled",
  settings: "Settings",
};

export type GoContext = {
  inboxSortMode: InboxSortMode;
  waitingEnabled: boolean;
  legacySentMailbox: boolean;
};

export function visibleGoTargets(ctx: GoContext): GoTarget[] {
  return GO_TARGETS.filter((target) => {
    if (target.requires === "waiting" && !ctx.waitingEnabled) return false;
    if (target.requires === "sent" && !ctx.legacySentMailbox) return false;
    return true;
  });
}

export function goTargetLabel(target: GoTarget, mode: InboxSortMode): string {
  if (target.id === "inbox") return mode === "z8l" ? "Inbox" : "Primary";
  if (target.id === "feed") return mode === "z8l" ? "Feed" : "Social";
  if (target.id === "paper") return mode === "z8l" ? "Paper Trail" : "Updates";
  return FALLBACK_LABEL[target.id];
}

function inboxNav(id: "primary" | "social" | "updates", mode: InboxSortMode): Nav {
  if (mode === "gmail") return { kind: "tab", tab: id };
  if (id === "primary") return { kind: "z8l", bucket: "imbox" };
  if (id === "updates") return { kind: "z8l", bucket: "paperTrail" };
  return { kind: "z8l", bucket: "feed" };
}

export function goTargetForShortcut(id: ShortcutId, ctx: GoContext): GoTarget | null {
  return visibleGoTargets(ctx).find((target) => target.shortcut === id) ?? null;
}

export function matchGoTarget(key: string, ctx: GoContext): GoTarget | null {
  const normalized = normalizeShortcutKey(key);
  if (!normalized) return null;
  return visibleGoTargets(ctx).find((target) => target.key === normalized) ?? null;
}

/** How long the go-to hint stays up with no further key. */
export const GO_HINT_IDLE_MS = 1500;

/** Leader keycaps, then the second key. Empty when Go to is unbound. */
export function goSequenceParts(leader: ShortcutBinding, second: string): string[] {
  if (!leader.key) return [];
  const label = second.length === 1 ? second.toUpperCase() : second;
  return [...shortcutKeyParts(leader), label];
}

export function initialGoIndex(targets: GoTarget[], nav: Nav): number {
  const id = targetIdForNav(nav);
  const index = id ? targets.findIndex((target) => target.id === id) : -1;
  return index >= 0 ? index : 0;
}

export function goAction(target: GoTarget, ctx: GoContext): { kind: "settings" } | { kind: "nav"; nav: Nav } {
  switch (target.id) {
    case "settings":
      return { kind: "settings" };
    case "inbox":
      return { kind: "nav", nav: inboxNav("primary", ctx.inboxSortMode) };
    case "unread":
      return { kind: "nav", nav: { kind: "unread" } };
    case "waiting":
      return { kind: "nav", nav: { kind: "waiting" } };
    case "feed":
      return { kind: "nav", nav: inboxNav("social", ctx.inboxSortMode) };
    case "paper":
      return { kind: "nav", nav: inboxNav("updates", ctx.inboxSortMode) };
    case "sent":
      return { kind: "nav", nav: { kind: "mailbox", mailbox: "sent" } };
    case "drafts":
      return { kind: "nav", nav: { kind: "mailbox", mailbox: "drafts" } };
    case "archive":
      return { kind: "nav", nav: { kind: "mailbox", mailbox: "archive" } };
    case "spam":
      return { kind: "nav", nav: { kind: "mailbox", mailbox: "spam" } };
    case "trash":
      return { kind: "nav", nav: { kind: "mailbox", mailbox: "trash" } };
    case "snoozed":
      return { kind: "nav", nav: { kind: "snoozed" } };
    case "scheduled":
      return { kind: "nav", nav: { kind: "scheduled" } };
  }
}

function targetIdForNav(nav: Nav): GoTargetId | null {
  switch (nav.kind) {
    case "unread":
      return "unread";
    case "waiting":
      return "waiting";
    case "snoozed":
      return "snoozed";
    case "scheduled":
      return "scheduled";
    case "z8l":
      if (nav.bucket === "imbox") return "inbox";
      if (nav.bucket === "feed") return "feed";
      return "paper";
    case "tab":
      if (nav.tab === "primary") return "inbox";
      if (nav.tab === "social") return "feed";
      if (nav.tab === "updates") return "paper";
      return null;
    case "mailbox":
      if (nav.mailbox === "sent") return "sent";
      if (nav.mailbox === "drafts") return "drafts";
      if (nav.mailbox === "archive") return "archive";
      if (nav.mailbox === "spam") return "spam";
      if (nav.mailbox === "trash") return "trash";
      return null;
    case "label":
      return null;
  }
}
