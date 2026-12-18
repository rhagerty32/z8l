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

/**
 * Open at the bottom. A newest message taller than the pane, or a long body whose
 * frame has not been measured yet, opens at the start of that message.
 */
export function newestOpenScroll(input: {
  messageHeight: number;
  clientHeight: number;
  textLength: number;
}): "bottom" | "message-top" {
  if (input.clientHeight <= 0) return "bottom";
  if (input.messageHeight > input.clientHeight) return "message-top";
  if (input.textLength > 1200) return "message-top";
  return "bottom";
}

export function scrollTopForFirstUnread(offsetTop: number, slack = 0): number {
  return Math.max(0, offsetTop - slack);
}

/**
 * After the open placement, a taller image or a fuller body must not move the reader.
 * A new message (the count changed) may still follow.
 */
export function shouldFollowThreadGrowth(input: { placed: boolean; placedCount: number; messageCount: number }): boolean {
  if (!input.placed) return true;
  return input.messageCount !== input.placedCount;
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

/** Subpixel remainder. The reader is on the floor. */
export const THREAD_STICK_FLOOR_PX = 1;

/**
 * Decide whether the next scroll event is still glued to the latest message.
 * An upward move leaves the floor at once. Later events stay detached until
 * the reader returns to the floor. The 40px slack applies only when the
 * reader has not moved up.
 */
export function settleThreadStick(input: {
  distanceFromBottom: number;
  movedUp: boolean;
  detached: boolean;
}): { stickToBottom: boolean; detached: boolean; blockResizePin: boolean } {
  if (input.distanceFromBottom <= THREAD_STICK_FLOOR_PX) {
    return { stickToBottom: true, detached: false, blockResizePin: false };
  }
  if (input.movedUp || input.detached) {
    return { stickToBottom: false, detached: true, blockResizePin: true };
  }
  const stickToBottom = input.distanceFromBottom <= THREAD_OPEN_BOTTOM_SLACK_PX;
  return { stickToBottom, detached: false, blockResizePin: !stickToBottom };
}

export function elementOffsetInScroller(scrollerTop: number, scrollerScrollTop: number, elementTop: number): number {
  return elementTop - scrollerTop + scrollerScrollTop;
}