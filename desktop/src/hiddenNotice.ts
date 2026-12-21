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

/** Gmail category labels for hidden rows. Folded into Inbox, they still notify. */
export function hiddenCategoryLabelIds(tabs: readonly string[]): string[] {
  const ids: string[] = [];
  for (const tab of tabs) {
    if (tab in TAB_LABEL) ids.push(TAB_LABEL[tab as keyof typeof TAB_LABEL]);
  }
  return ids;
}

/** Sidebar category rows that are off. Their unarchived inbox mail folds into Inbox. */
export function hiddenCategoryTabs(items: Readonly<Record<string, boolean>>): InboxTab[] {
  return HIDDEN_NOTICE_TABS.filter((tab) => !sidebarItemOn(items, `view:${tab}`));
}

/** Inbox shows Primary plus every category tab the user hid. */
export function inboxHoldsTab(tab: string | null | undefined, hiddenTabs: readonly string[]): boolean {
  const id = tab || "primary";
  return id === "primary" || hiddenTabs.includes(id);
}

export function inboxHoldsConversation(
  conversation: { mailbox: string; inboxTab?: string | null },
  hiddenTabs: readonly string[],
): boolean {
  return conversation.mailbox === "inbox" && inboxHoldsTab(conversation.inboxTab, hiddenTabs);
}

/**
 * Gmail list behind Inbox. Hidden categories are not on Primary's page, so Inbox
 * pages the whole unarchived mailbox and keeps only the tabs it still holds.
 */
export function inboxPrefixKey(hiddenTabs: readonly string[]): "box:inbox" | "box:tab:primary" {
  return hiddenTabs.length > 0 ? "box:inbox" : "box:tab:primary";
}

/** True when this Gmail prefix is the list Inbox is paging. Folded Sent uses the same keys. */
export function isInboxPrefixKey(key: string | null): boolean {
  return key === "box:inbox" || key === "box:tab:primary";
}

/** Unread that can still show a banner. Folded category unread stays in the total. */
export function noticeBadgeCount(accountUnread: number, hiddenRemoteUnread = 0): number {
  const account = Number.isFinite(accountUnread) ? accountUnread : 0;
  const hidden = Number.isFinite(hiddenRemoteUnread) ? hiddenRemoteUnread : 0;
  return Math.max(0, account - Math.max(0, hidden));
}
