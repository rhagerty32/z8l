/**
 * Thread motion decisions: when a change inside an open thread animates, when the view stays pinned
 * to the bottom, and when a "New message" pill is offered instead of moving the reader.
 *
 * Pure data in, pure data out, so the rules are unit-tested without a DOM.
 */

export const THREAD_MOTION_MS = 260;
export const THREAD_ENTER_SLIDE_PX = 14;
/** Same ease-out curve as the rest of the app (--ease-out). */
export const THREAD_MOTION_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Matches threadScrolledToEnd in Thread.tsx. */
export const THREAD_BOTTOM_SLACK_PX = 40;

export type MotionRow = {
  /** Presented timeline item id (message id, `date-…`, `digest-…`, `cluster-…`). */
  id: string;
  kind: "message" | "date" | "event" | "digest" | "cluster" | "typing";
  /** Message ids this row shows, in order. A digest or cluster row shows several. */
  messageIDs: string[];
  /** The row is the user's own message (a sent reply). */
  own: boolean;
};

export type MotionSkipReason = "initial" | "thread-switch" | "view-switch" | "reduced-motion" | "bulk" | null;

export type ThreadMotionInput = {
  threadID: string;
  /** Thread id of the previous commit in this pane; null before the first commit. */
  previousThreadID: string | null;
  /** Rows of the previous commit; null before the first commit. */
  previousRows: readonly MotionRow[] | null;
  nextRows: readonly MotionRow[];
  /** Reader was at (or within slack of) the bottom before the change. */
  atBottom: boolean;
  reducedMotion: boolean;
  /** Files view is showing instead of the messages. */
  filesView?: boolean;
  findOpen?: boolean;
};

export type ThreadMotionPlan = {
  animate: boolean;
  skipReason: MotionSkipReason;
  /** Rows that are new in this commit (top-level timeline rows). */
  entering: string[];
  /** Rows that went away in this commit. */
  leaving: string[];
  /** Message ids that are new and sit after every message that was already shown. */
  appendedMessages: string[];
  /** New message ids that sit before already-shown messages (older mail arriving late). */
  earlierMessages: string[];
  /** Keep the reader at the bottom through the change. */
  pinToBottom: boolean;
  /** Offer a "New message" pill instead of moving the reader. */
  showNewMessagePill: boolean;
  newMessageCount: number;
};

/** More changed rows than this in one commit is a reload or regroup, not a conversation beat. */
const BULK_CHANGE_ROWS = 6;

function messageOrder(rows: readonly MotionRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const id of row.messageIDs) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function decideThreadMotion(input: ThreadMotionInput): ThreadMotionPlan {
  const none: ThreadMotionPlan = {
    animate: false,
    skipReason: null,
    entering: [],
    leaving: [],
    appendedMessages: [],
    earlierMessages: [],
    pinToBottom: false,
    showNewMessagePill: false,
    newMessageCount: 0,
  };

  if (input.previousRows === null || input.previousThreadID === null) {
    return { ...none, skipReason: "initial" };
  }
  if (input.previousThreadID !== input.threadID) {
    return { ...none, skipReason: "thread-switch" };
  }

  const prevRowIDs = new Set(input.previousRows.map((row) => row.id));
  const nextRowIDs = new Set(input.nextRows.map((row) => row.id));
  const entering = input.nextRows.filter((row) => !prevRowIDs.has(row.id)).map((row) => row.id);
  const leaving = input.previousRows.filter((row) => !nextRowIDs.has(row.id)).map((row) => row.id);

  const prevMessages = messageOrder(input.previousRows);
  const nextMessages = messageOrder(input.nextRows);
  const prevMessageSet = new Set(prevMessages);
  const nextMessageSet = new Set(nextMessages);
  // The newest previous message that is still here. If the old last message left in the same
  // update, the one before it still marks where new mail starts.
  const lastPrev = [...prevMessages].reverse().find((id) => nextMessageSet.has(id));
  const lastPrevIndex = lastPrev === undefined ? -1 : nextMessages.indexOf(lastPrev);
  const appendedMessages: string[] = [];
  const earlierMessages: string[] = [];
  nextMessages.forEach((id, index) => {
    if (prevMessageSet.has(id)) return;
    // A message that lands after the previously-last message is new mail (or a sent reply).
    // One that lands before it is older mail.
    if (lastPrevIndex >= 0 && index > lastPrevIndex) appendedMessages.push(id);
    else if (lastPrevIndex < 0 && prevMessages.length === 0) appendedMessages.push(id);
    else earlierMessages.push(id);
  });
  const removedMessages = prevMessages.filter((id) => !nextMessageSet.has(id));

  const changed = entering.length + leaving.length + removedMessages.length;
  let skipReason: MotionSkipReason = null;
  if (input.filesView) skipReason = "view-switch";
  else if (input.reducedMotion) skipReason = "reduced-motion";
  else if (changed > BULK_CHANGE_ROWS) skipReason = "bulk";

  const animate = skipReason === null && (entering.length > 0 || leaving.length > 0 || removedMessages.length > 0);

  // New mail while the reader is scrolled up: offer the pill, never move them.
  const incoming = appendedMessages.length;
  const showNewMessagePill = incoming > 0 && !input.atBottom && !input.findOpen;
  const pinToBottom = input.atBottom && !input.findOpen;

  return {
    animate,
    skipReason,
    entering,
    leaving,
    appendedMessages,
    earlierMessages,
    pinToBottom,
    showNewMessagePill,
    newMessageCount: showNewMessagePill ? incoming : 0,
  };
}

export function newMessagePillLabel(count: number): string {
  return count > 1 ? `${count} new messages` : "New message";
}

export function threadAtBottom(metrics: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop <= THREAD_BOTTOM_SLACK_PX;
}

export type PresenceEntry<T> = {
  key: string;
  item: T;
  exiting: boolean;
};

/**
 * Keep rows that just disappeared in the list, flagged `exiting`, at the spot they held, so the
 * renderer can collapse them before they unmount. Exiting rows that are still exiting stay put;
 * a row that comes back (undo) stops exiting.
 */
export function reconcilePresence<T>(
  previous: readonly PresenceEntry<T>[],
  next: readonly T[],
  keyOf: (item: T) => string,
): PresenceEntry<T>[] {
  const nextKeys = new Set(next.map(keyOf));
  const out: PresenceEntry<T>[] = [];
  const placed = new Set<string>();
  // Walk the previous order; before each previous entry, emit any new entries that precede its
  // successor in `next`.
  const nextIndex = new Map<string, number>();
  next.forEach((item, i) => nextIndex.set(keyOf(item), i));
  let cursor = 0;
  const emitNextUntil = (limit: number) => {
    while (cursor < limit) {
      const item = next[cursor]!;
      const key = keyOf(item);
      if (!placed.has(key)) {
        out.push({ key, item, exiting: false });
        placed.add(key);
      }
      cursor += 1;
    }
  };
  for (const entry of previous) {
    const at = nextIndex.get(entry.key);
    if (at !== undefined) {
      emitNextUntil(at + 1);
      continue;
    }
    // Gone from next: keep it as an exiting ghost where it was.
    if (!placed.has(entry.key)) {
      out.push({ key: entry.key, item: entry.item, exiting: true });
      placed.add(entry.key);
    }
  }
  emitNextUntil(next.length);
  // Refresh item data for live rows.
  const fresh = new Map(next.map((item) => [keyOf(item), item] as const));
  return out.map((entry) => {
    const item = fresh.get(entry.key);
    return item === undefined ? entry : { key: entry.key, item, exiting: false };
  }).filter((entry) => nextKeys.has(entry.key) || entry.exiting);
}

export function dropExiting<T>(entries: readonly PresenceEntry<T>[], keys: ReadonlySet<string>): PresenceEntry<T>[] {
  return entries.filter((entry) => !(entry.exiting && keys.has(entry.key)));
}
