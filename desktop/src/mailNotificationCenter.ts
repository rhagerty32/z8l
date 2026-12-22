import { desktopAPI } from "./desktopApi.ts";
import { skipsHiddenCategory } from "./hiddenNotice.ts";

export type BannerConversation = {
  id: string;
  gmailThreadID?: string | null;
  unread: boolean;
  mailbox: string;
  inboxTab?: string | null;
};

const MAIL_PREFIX = "z8l.mail.";

/** Tokens for threads that still count toward a mail banner. Parked category rows do not. */
export function keptBannerTokens(
  conversations: readonly BannerConversation[],
  hiddenTabs: readonly string[] = [],
): Set<string> {
  const keep = new Set<string>();
  for (const conversation of conversations) {
    if (!conversation.unread) continue;
    if (conversation.mailbox === "spam" || conversation.mailbox === "trash") continue;
    if (skipsHiddenCategory(conversation, hiddenTabs)) continue;
    keep.add(conversation.id);
    if (conversation.gmailThreadID) {
      keep.add(conversation.gmailThreadID);
      keep.add(`thread:${conversation.gmailThreadID}`);
    }
  }
  return keep;
}

/** Tokens that left the unread set since the previous pass. */
export function leftBannerTokens(previous: ReadonlySet<string> | null, next: ReadonlySet<string>): string[] {
  if (!previous) return [];
  const drop: string[] = [];
  for (const token of previous) {
    if (!next.has(token)) drop.push(token);
  }
  return drop;
}

function bareID(delivered: string): string {
  const withoutMail = delivered.startsWith(MAIL_PREFIX) ? delivered.slice(MAIL_PREFIX.length) : delivered;
  return withoutMail.startsWith("thread:") ? withoutMail.slice("thread:".length) : withoutMail;
}

/**
 * Delivered banners whose thread is in this window and no longer counts as unread.
 * A banner for a thread this window has not loaded stays until the badge hits zero.
 */
export function staleDeliveredBannerIDs(
  conversations: readonly BannerConversation[],
  deliveredIDs: readonly string[],
  hiddenTabs: readonly string[] = [],
): string[] {
  const keep = keptBannerTokens(conversations, hiddenTabs);
  const known = new Set<string>();
  for (const conversation of conversations) {
    known.add(conversation.id);
    if (conversation.gmailThreadID) {
      known.add(conversation.gmailThreadID);
      known.add(`thread:${conversation.gmailThreadID}`);
    }
  }
  const drop = new Set<string>();
  for (const delivered of deliveredIDs) {
    const bare = bareID(delivered);
    if (keep.has(bare) || keep.has(delivered)) continue;
    if (!known.has(bare) && !known.has(delivered)) continue;
    drop.add(bare);
  }
  return [...drop];
}

export function planMailBannerSync(input: {
  badgeCount: number;
  conversations: readonly BannerConversation[];
  deliveredIDs: readonly string[];
  leftTokens?: readonly string[];
  hiddenTabs?: readonly string[];
}): { clearAll: boolean; dropIDs: string[] } {
  if (input.badgeCount <= 0) return { clearAll: true, dropIDs: [] };
  const hiddenTabs = input.hiddenTabs ?? [];
  const dropIDs = [
    ...new Set([
      ...(input.leftTokens ?? []),
      ...staleDeliveredBannerIDs(input.conversations, input.deliveredIDs, hiddenTabs),
    ]),
  ];
  return { clearAll: false, dropIDs };
}

let seenAccount = false;
let accountEmail: string | null = null;
let lastSignature = "";
let previousKeep: Set<string> | null = null;
let generation = 0;

/** Keep Notification Center aligned with the dock unread count. */
export function syncMailBanners(input: {
  badgeCount: number;
  accountEmail: string | null;
  conversations: readonly BannerConversation[];
  hiddenTabs?: readonly string[];
}): void {
  const api = desktopAPI();
  if (!api?.dismissMailNotifications) return;

  const switched = seenAccount && accountEmail !== input.accountEmail;
  seenAccount = true;
  accountEmail = input.accountEmail;

  if (!input.accountEmail) {
    previousKeep = new Set();
    if (lastSignature !== "signed-out") {
      lastSignature = "signed-out";
      void api.dismissMailNotifications({ clearAll: true });
    }
    return;
  }

  const hiddenTabs = input.hiddenTabs ?? [];
  const keep = keptBannerTokens(input.conversations, hiddenTabs);
  const signature = `${input.badgeCount}\n${[...keep].sort().join("\n")}`;
  if (!switched && signature === lastSignature) return;
  const left = leftBannerTokens(previousKeep, keep);
  previousKeep = keep;
  lastSignature = signature;

  const gen = ++generation;
  const badgeCount = input.badgeCount;
  const conversations = input.conversations;
  void (async () => {
    if (gen !== generation) return;
    if (switched || badgeCount <= 0) {
      await api.dismissMailNotifications?.({ clearAll: true });
      return;
    }
    const delivered = (await api.deliveredMailNotificationIDs?.()) ?? [];
    if (gen !== generation) return;
    const plan = planMailBannerSync({
      badgeCount,
      conversations,
      deliveredIDs: delivered,
      leftTokens: left,
      hiddenTabs,
    });
    if (plan.dropIDs.length > 0) {
      await api.dismissMailNotifications?.({ conversationIDs: plan.dropIDs });
    }
  })();
}
