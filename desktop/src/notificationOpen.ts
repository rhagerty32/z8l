import { isMultiLayout, layoutHasID, type ThreadLayout } from "./threadLayout.ts";

/** What the mailbox looks like when a banner asks to open a thread. */
export type NotificationOpenView = {
  conversationIDs: ReadonlySet<string> | readonly string[];
  search: string;
  remoteSearch: unknown;
  threadLayout: ThreadLayout | null;
};

/** How to show the thread: leave search and splits that would hide it, then open it in its mailbox. */
export type NotificationOpenPlan = {
  conversationID: string;
  clearSearch: boolean;
  dropLayout: boolean;
};

function has(ids: NotificationOpenView["conversationIDs"], id: string): boolean {
  return Array.isArray(ids) ? ids.includes(id) : (ids as ReadonlySet<string>).has(id);
}

/**
 * Holds the banner click until its thread is in this window's mailbox. Main only sends an
 * open once its cache has the thread, but this window may still be catching up (a resync
 * after a missed delta), so the request waits here and runs on the next snapshot or delta.
 */
export class NotificationOpenQueue {
  private waiting: string | null = null;

  request(id: string): void {
    const clean = id.trim();
    if (clean) this.waiting = clean;
  }

  pending(): string | null {
    return this.waiting;
  }

  /** The plan to open the waiting thread, or null when there is none or it has not arrived. Clears it once planned. */
  take(view: NotificationOpenView): NotificationOpenPlan | null {
    const id = this.waiting;
    if (!id || !has(view.conversationIDs, id)) return null;
    this.waiting = null;
    return {
      conversationID: id,
      clearSearch: Boolean(view.search.trim()) || Boolean(view.remoteSearch),
      // A split that does not include the thread would only move focus between other panes.
      dropLayout: isMultiLayout(view.threadLayout) && !layoutHasID(view.threadLayout, id),
    };
  }
}
