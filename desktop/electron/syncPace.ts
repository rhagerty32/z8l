/** Fallback history.list poll while a window is focused. Push still does the real-time work. */
export const FALLBACK_POLL_FOCUSED_MS = 30_000;
/** Relaxed poll while the app is unfocused or backgrounded. */
export const FALLBACK_POLL_BACKGROUND_MS = 120_000;
/** Ignore a second focus poll inside this window so rapid switches do not spam Gmail. */
export const FOCUS_POLL_DEBOUNCE_MS = 2_500;

export type PollReason = "timer" | "focus" | "wake" | "unlock" | "online" | "push";

export type PollDecision = "run" | "queue" | "skip";

/** Focus polls debounce. A poll that arrives while a sync is running is queued, never dropped. */
export function decidePoll(input: {
  reason: PollReason;
  syncing: boolean;
  now: number;
  lastFocusPollAt: number;
  debounceMs?: number;
}): PollDecision {
  const debounceMs = input.debounceMs ?? FOCUS_POLL_DEBOUNCE_MS;
  if (input.reason === "focus" && input.now - input.lastFocusPollAt < debounceMs) {
    return input.syncing ? "queue" : "skip";
  }
  if (input.syncing) return "queue";
  return "run";
}

/** Ceiling for failure backoff: even offline, check again at least this often. */
export const FALLBACK_POLL_MAX_MS = 15 * 60_000;

/**
 * Fallback poll interval. Consecutive sync failures double it (30s -> 60s ->
 * 120s ... focused) up to the ceiling, so an offline app stops hammering a
 * dead network every 30s; the first success restores the base interval.
 * Push, focus, wake, and online polls are not gated by this.
 */
export function fallbackPollMs(focused: boolean, consecutiveFailures = 0): number {
  const base = focused ? FALLBACK_POLL_FOCUSED_MS : FALLBACK_POLL_BACKGROUND_MS;
  if (consecutiveFailures <= 0) return base;
  return Math.min(FALLBACK_POLL_MAX_MS, base * 2 ** Math.min(consecutiveFailures, 5));
}

export type IncrementalWork = {
  /** Continue a catch-up that a previous pass could not finish. */
  continueCatchUp: boolean;
  /** Full Inbox/Sent walk. Periodic peek and full resync only. */
  restartCatchUp: boolean;
  peek: boolean;
  refreshLabelCounts: boolean;
};

/**
 * Push and ordinary incremental syncs stay on history.list plus the threads that
 * changed. The Inbox/Sent walk and a Gmail label-count refresh wait for the
 * periodic peek, a full resync, or a history delta that actually changed mail.
 */
export function incrementalSyncWork(input: {
  didFull: boolean;
  peekDue: boolean;
  catchUpTokens: boolean;
  mailboxChanged: boolean;
  userVisible: boolean;
}): IncrementalWork {
  if (input.didFull) {
    return { continueCatchUp: false, restartCatchUp: false, peek: false, refreshLabelCounts: true };
  }
  return {
    continueCatchUp: input.catchUpTokens,
    restartCatchUp: input.peekDue,
    peek: input.peekDue,
    refreshLabelCounts: input.peekDue || input.mailboxChanged || input.userVisible,
  };
}

/**
 * After history.list 404s, a full resync is gated. When the gate refuses, catch-up and peek
 * still have to run or the mailbox stays frozen until the next allowed full sync.
 */
export function historyExpiredRecovery(gateAcquired: boolean): {
  fullResync: boolean;
  catchUp: boolean;
  peek: boolean;
} {
  if (gateAcquired) return { fullResync: true, catchUp: true, peek: false };
  return { fullResync: false, catchUp: true, peek: true };
}

/** Newly arrived Inbox threads, newest first, so a click does not flash a skeleton. */
export function newInboxPrefetchIDs(
  arrived: readonly { id: string; mailbox: string; lastMessageAt: string; forkParentID?: string }[],
  knownIDs: ReadonlySet<string>,
): string[] {
  return arrived
    .filter((conversation) => conversation.mailbox === "inbox" && !conversation.forkParentID && !knownIDs.has(conversation.id))
    .sort((a, b) => (Date.parse(b.lastMessageAt) || 0) - (Date.parse(a.lastMessageAt) || 0))
    .map((conversation) => conversation.id);
}
