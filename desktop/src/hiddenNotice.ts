import { sidebarItemOn } from "./sidebarOrder.ts";
import type { InboxTab } from "./types.ts";

/** Category rows the user can hide. Inbox stays on, so Primary is not in this list. */
export const HIDDEN_NOTICE_TABS = ["social", "promotions", "updates", "forums"] as const satisfies readonly InboxTab[];

const TAB_LABEL: Record<(typeof HIDDEN_NOTICE_TABS)[number], string> = {
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

type SidebarFoldPrefs = {
  sidebarItems: Readonly<Record<string, boolean>>;
  foldHiddenCategories: boolean;
};

/** Gmail category labels for hidden rows. Parked rows skip Apple push and the quit watcher. */
export function hiddenCategoryLabelIds(tabs: readonly string[]): string[] {
  const ids: string[] = [];
  for (const tab of tabs) {
    if (tab in TAB_LABEL) ids.push(TAB_LABEL[tab as keyof typeof TAB_LABEL]);
  }
  return ids;
}

/** Sidebar category rows that are off. */
export function hiddenCategoryTabs(items: Readonly<Record<string, boolean>>): InboxTab[] {
  return HIDDEN_NOTICE_TABS.filter((tab) => !sidebarItemOn(items, `view:${tab}`));
}

/**
 * Hidden category tabs whose unarchived inbox mail lands in Inbox.
 * Empty unless Settings › Sidebar folding is on.
 */
export function foldedInboxTabs(prefs: SidebarFoldPrefs): InboxTab[] {
  return prefs.foldHiddenCategories ? hiddenCategoryTabs(prefs.sidebarItems) : [];
}

/**
 * Hidden category tabs parked outside Inbox, unread counts, and notifications.
 * Empty when folding is on.
 */
export function parkedInboxTabs(prefs: SidebarFoldPrefs): InboxTab[] {
  return prefs.foldHiddenCategories ? [] : hiddenCategoryTabs(prefs.sidebarItems);
}

/** Inbox shows Primary plus every category tab currently folded in. */
export function inboxHoldsTab(tab: string | null | undefined, foldTabs: readonly string[]): boolean {
  const id = tab || "primary";
  return id === "primary" || foldTabs.includes(id);
}

export function inboxHoldsConversation(
  conversation: { mailbox: string; inboxTab?: string | null },
  foldTabs: readonly string[],
): boolean {
  return conversation.mailbox === "inbox" && inboxHoldsTab(conversation.inboxTab, foldTabs);
}

/**
 * Gmail list behind Inbox. Primary is inbox-minus-other-categories locally,
 * so Inbox always pages the whole unarchived mailbox and keeps only the tabs
 * it still holds. The CATEGORY_PERSONAL page alone hides categories-off and
 * unlabeled inbox mail (and threads whose latest message is a sent reply).
 */
export function inboxPrefixKey(_foldTabs: readonly string[] = []): "box:inbox" {
  return "box:inbox";
}

/** True when this Gmail prefix is the list Inbox is paging. Folded Sent uses the same keys. */
export function isInboxPrefixKey(key: string | null): boolean {
  return key === "box:inbox" || key === "box:tab:primary";
}

/** Parked hidden-category mail stays out of banners and the visible unread total. */
export function skipsHiddenCategory(
  conversation: { mailbox: string; inboxTab?: string | null },
  parkedTabs: readonly string[],
): boolean {
  if (parkedTabs.length === 0 || conversation.mailbox !== "inbox") return false;
  return parkedTabs.includes(conversation.inboxTab || "primary");
}

/** Unread that can still show a banner. Parked category unread is subtracted. */
export function noticeBadgeCount(accountUnread: number, hiddenRemoteUnread = 0): number {
  const account = Number.isFinite(accountUnread) ? accountUnread : 0;
  const hidden = Number.isFinite(hiddenRemoteUnread) ? hiddenRemoteUnread : 0;
  return Math.max(0, account - Math.max(0, hidden));
}
