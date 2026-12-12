import { isHiddenReaction } from "./reactionRules";
import type { Message } from "./types";

/** Same slack as threadScrolledToEnd in Thread.tsx. */
export const THREAD_OPEN_BOTTOM_SLACK_PX = 40;

export type ThreadOpenScrollTarget = "bottom" | "first-unread-top";

export type ThreadOpenScrollMetrics = {
  scrollHeight: number;
  clientHeight: number;
  firstUnreadOffsetTop: number;
  firstUnreadHeight: number;
};

/** First visible unread message in timeline order, ignoring reaction-only unread. */
export function firstUnreadMessageId(visible: readonly Message[], thread: readonly Message[]): string | null {
  for (const message of visible) {
    if (!message.unread) continue;
    if (message.isDraft && !message.scheduledAt) continue;
    if (isHiddenReaction(message, thread)) continue;
    return message.id;
  }
  return null;
}

/**
 * Whether opening should pin to the bottom or align the top of the first unread message.
 * Short trailing unread that is already fully visible when pinned to the bottom stays at bottom.
 */
export function decideThreadOpenScrollTarget(
  firstUnreadID: string | null,
  metrics: ThreadOpenScrollMetrics | null,
): ThreadOpenScrollTarget {
  if (!firstUnreadID || !metrics) return "bottom";
  const { scrollHeight, clientHeight, firstUnreadOffsetTop } = metrics;
  if (scrollHeight <= clientHeight) return "bottom";
  const maxScrollTop = scrollHeight - clientHeight;
  if (firstUnreadOffsetTop >= maxScrollTop) return "bottom";
  return "first-unread-top";
}

export function scrollTopForFirstUnread(offsetTop: number, slack = 0): number {
  return Math.max(0, offsetTop - slack);
}

/** Resize and late image loads pin only when the reader is stuck to the bottom and not opening unread. */
export function shouldPinThreadOnResize(input: {
  stickToBottom: boolean;
  blockResizePin: boolean;
  findOpen: boolean;
}): boolean {
  if (input.findOpen || input.blockResizePin || !input.stickToBottom) return false;
  return true;
}

export function elementOffsetInScroller(scrollerTop: number, scrollerScrollTop: number, elementTop: number): number {
  return elementTop - scrollerTop + scrollerScrollTop;
}