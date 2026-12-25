/**
 * History-expired recovery gate + parked-thread state (sync audit 2026-12-25).
 *
 * Resync gate: the old gate was consumed before the full sync ran, so a
 * failed recovery still burned it, and every poll while the gate refused
 * re-ran catch-up + peek + pending drain against the same stuck cursor
 * (~8,000 quota units a poll against a 6,000/min budget). This gate is only
 * consumed by a full sync that succeeds; a failed one backs off briefly;
 * and while recovery is blocked for the same history cursor, the expensive
 * catch-up/peek/drain runs at most once per recovery interval instead of
 * every 30s poll.
 */

export type ResyncDecision = "full" | "recover" | "skip";

const RECOVERY_INTERVAL_MS = 10 * 60_000;
const FULL_WAIT_BASE_MS = 10 * 60_000;
const FULL_WAIT_MAX_MS = 2 * 60 * 60_000;
const FAILURE_WAIT_BASE_MS = 60_000;
const FAILURE_WAIT_MAX_MS = 30 * 60_000;

export class SyncFixResyncGate {
  private lastFullSuccessAt = 0;
  private successStrikes = 0;
  private failureStrikes = 0;
  private blockedUntil = 0;
  private blockedHistoryID: string | null = null;

  private fullWaitMs(): number {
    return Math.min(FULL_WAIT_MAX_MS, FULL_WAIT_BASE_MS * 2 ** Math.max(0, this.successStrikes - 1));
  }

  /** When the next automatic full resync is allowed. 0 means now. */
  retryInMs(now: number): number {
    if (this.lastFullSuccessAt === 0) return 0;
    return Math.max(0, this.lastFullSuccessAt + this.fullWaitMs() - now);
  }

  /**
   * Decide what a history-expired poll may do. `recover` means one bounded
   * catch-up + peek + drain pass; the caller must not repeat it until the
   * interval passes (this records the block). A user-visible request always
   * gets at least `recover`.
   */
  decide(now: number, historyID: string, userVisible: boolean): ResyncDecision {
    if (this.lastFullSuccessAt > 0 && now - this.lastFullSuccessAt > 24 * 60 * 60_000) {
      this.successStrikes = 0;
    }
    const sameCursor = this.blockedHistoryID === historyID;
    if (now < this.blockedUntil && sameCursor && !userVisible) return "skip";
    if (this.retryInMs(now) === 0 && now >= this.blockedUntil) return "full";
    if (now < this.blockedUntil && sameCursor && userVisible) return "recover";
    const priorBlock = sameCursor ? this.blockedUntil : 0;
    this.blockedHistoryID = historyID;
    const gateOpensAt = this.lastFullSuccessAt > 0 ? this.lastFullSuccessAt + this.fullWaitMs() : now;
    this.blockedUntil = Math.min(Math.max(gateOpensAt, now), now + RECOVERY_INTERVAL_MS);
    if (this.blockedUntil <= now) this.blockedUntil = now + RECOVERY_INTERVAL_MS;
    this.blockedUntil = Math.max(this.blockedUntil, priorBlock);
    return "recover";
  }

  recordFullSuccess(now: number): void {
    this.lastFullSuccessAt = now;
    this.successStrikes += 1;
    this.failureStrikes = 0;
    this.blockedUntil = 0;
    this.blockedHistoryID = null;
  }

  /** A failed full sync does not consume the success gate, but must not retry every poll. */
  recordFullFailure(now: number, historyID: string): void {
    this.failureStrikes += 1;
    const wait = Math.min(FAILURE_WAIT_MAX_MS, FAILURE_WAIT_BASE_MS * 2 ** Math.max(0, this.failureStrikes - 1));
    this.blockedHistoryID = historyID;
    this.blockedUntil = Math.max(this.blockedUntil, now + wait);
  }

  reset(): void {
    this.lastFullSuccessAt = 0;
    this.successStrikes = 0;
    this.failureStrikes = 0;
    this.blockedUntil = 0;
    this.blockedHistoryID = null;
  }
}

/**
 * Parked-thread requirements, persisted across restarts.
 *
 * `pendingRequired`/`pendingMisses` used to live only in memory: quit with a
 * thread parked for a short read and the restart accepted the short read,
 * cleared the park, and the missing message was lost. Required sets were
 * also overwritten per delta instead of unioned. Rows are stored through the
 * existing action-payload bucket (see syncWorker) with the account they
 * belong to; a different account never inherits them.
 */
export type SyncFixPendingRow = {
  threadID: string;
  required: string[];
  misses: number;
  lastMissAt: number;
  /** A known thread Gmail 404ed: removal is parked until a later recheck also 404s. */
  removalFirstSeenAt?: number;
  removalStrikes?: number;
};

export type SyncFixPendingState = {
  account: string;
  rows: Map<string, SyncFixPendingRow>;
};

export function serializeSyncFixPending(state: SyncFixPendingState): unknown[] {
  return [...state.rows.values()].map((row) => ({ account: state.account, ...row }));
}

export function parseSyncFixPending(raw: unknown[], account: string): SyncFixPendingState {
  const rows = new Map<string, SyncFixPendingRow>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.account !== account) continue;
    if (typeof row.threadID !== "string" || !row.threadID) continue;
    const required = Array.isArray(row.required)
      ? [...new Set(row.required.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [];
    rows.set(row.threadID, {
      threadID: row.threadID,
      required,
      misses: typeof row.misses === "number" && Number.isFinite(row.misses) ? Math.max(0, Math.floor(row.misses)) : 0,
      lastMissAt: typeof row.lastMissAt === "number" && Number.isFinite(row.lastMissAt) ? row.lastMissAt : 0,
      removalFirstSeenAt:
        typeof row.removalFirstSeenAt === "number" && Number.isFinite(row.removalFirstSeenAt)
          ? row.removalFirstSeenAt
          : undefined,
      removalStrikes:
        typeof row.removalStrikes === "number" && Number.isFinite(row.removalStrikes)
          ? Math.max(0, Math.floor(row.removalStrikes))
          : undefined,
    });
  }
  return { account, rows };
}

export const SYNC_FIX_MAX_MISSES = 6;
/** Drain batches run seconds apart; a miss only counts once a minute so 6 misses is not one poll. */
export const SYNC_FIX_MISS_INTERVAL_MS = 60_000;
/** A 404 removal is accepted only on a recheck at least this much later. */
export const SYNC_FIX_REMOVAL_RECHECK_MS = 60_000;

function rowFor(state: SyncFixPendingState, threadID: string): SyncFixPendingRow {
  let row = state.rows.get(threadID);
  if (!row) {
    row = { threadID, required: [], misses: 0, lastMissAt: 0 };
    state.rows.set(threadID, row);
  }
  return row;
}

/** Union required message ids into the parked state. Returns true when anything changed. */
export function unionSyncFixRequired(
  state: SyncFixPendingState,
  requiredByThread: Readonly<Record<string, readonly string[]>>,
): boolean {
  let changed = false;
  for (const [threadID, ids] of Object.entries(requiredByThread)) {
    if (!threadID || ids.length === 0) continue;
    const row = rowFor(state, threadID);
    for (const id of ids) {
      if (id && !row.required.includes(id)) {
        row.required.push(id);
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Note one short-read miss per withheld thread. Returns the threads that have
 * used up their misses and may now be accepted as-is.
 */
export function noteSyncFixMisses(
  state: SyncFixPendingState,
  withheldThreadIDs: readonly string[],
  now: number,
): { giveUp: string[]; changed: boolean } {
  const giveUp: string[] = [];
  let changed = false;
  for (const threadID of withheldThreadIDs) {
    const row = rowFor(state, threadID);
    if (now - row.lastMissAt < SYNC_FIX_MISS_INTERVAL_MS) continue;
    row.lastMissAt = now;
    row.misses += 1;
    changed = true;
    if (row.misses >= SYNC_FIX_MAX_MISSES) giveUp.push(threadID);
  }
  return { giveUp, changed };
}

/** Drop rows for threads no longer parked (and not awaiting a removal recheck). */
export function pruneSyncFixPending(state: SyncFixPendingState, stillParked: ReadonlySet<string>): boolean {
  let changed = false;
  for (const [threadID, row] of [...state.rows]) {
    if (stillParked.has(threadID)) continue;
    if (row.removalFirstSeenAt !== undefined) continue;
    state.rows.delete(threadID);
    changed = true;
  }
  return changed;
}

/**
 * A known thread 404ed. First sight parks the removal (transient 404s delete
 * known mail locally otherwise); a recheck at least a minute later that also
 * 404s accepts it. Returns true when the removal may be applied now.
 */
export function noteSyncFixRemoval(state: SyncFixPendingState, threadID: string, now: number): boolean {
  const row = rowFor(state, threadID);
  if (row.removalFirstSeenAt === undefined) {
    row.removalFirstSeenAt = now;
    row.removalStrikes = 1;
    return false;
  }
  row.removalStrikes = (row.removalStrikes ?? 1) + 1;
  return now - row.removalFirstSeenAt >= SYNC_FIX_REMOVAL_RECHECK_MS;
}

/** The thread came back: forget any parked removal/requirement for it. */
export function clearSyncFixPending(state: SyncFixPendingState, threadID: string): boolean {
  return state.rows.delete(threadID);
}
