/** Timing and layout helpers for send and draft confidence motion. */

export const SEND_UNDO_MS = 5000;
export const SEND_QUEUE_SPIN_MS = 100;
export const SEND_HANDOFF_MS = 260;
export const SEND_CHECK_MS = 760;
export const DRAFT_SAVED_MS = 1600;

export function remainingUndoMs(until: number, now = Date.now()): number {
  if (!Number.isFinite(until)) return 0;
  return Math.max(0, until - now);
}

/** Negative delay so a remounted hairline continues from the real remaining time. */
export function undoHairlineDelayMs(until: number, duration = SEND_UNDO_MS, now = Date.now()): number {
  const remaining = remainingUndoMs(until, now);
  return remaining - duration;
}

export function sendIsQueueing(keys: readonly string[], key: string): boolean {
  return keys.includes(key);
}

export function messageSendPhase(
  messageID: string,
  undoIDs: readonly string[],
  sendingIDs: readonly string[],
  justSentIDs: readonly string[],
  queuedIDFor: (id: string, list: readonly string[]) => string | null,
): "undo" | "sending" | "sent" | null {
  if (queuedIDFor(messageID, undoIDs)) return "undo";
  if (queuedIDFor(messageID, sendingIDs)) return "sending";
  if (queuedIDFor(messageID, justSentIDs) || justSentIDs.includes(messageID)) return "sent";
  return null;
}
