/**
 * Periodic reconciliation: the safety net under history.list.
 *
 * History sync is the primary path and peek/catch-up cover Inbox+Sent, but a
 * change history missed (dropped record, cursor jumped, another client moved
 * mail during a gap) otherwise stays wrong until a full sync. Full sync
 * already gap-reconciles (see gapReconcileCandidates in gmailSync.ts); this
 * module is the same idea on a timer for the incremental path: list the
 * first page of every mailbox, diff against the local cache, and hand the
 * caller thread ids to re-fetch through the pending drain. Absence from a
 * fresh list never evicts or deletes anything by itself — it only earns a
 * re-fetch, and the fetched thread's own labels decide where it belongs.
 *
 * Pure: no Electron, no Gmail client, no clock reads. The caller lists,
 * stamps, queues, and drains.
 */

/** How often the incremental path re-lists every mailbox. */
export const RECONCILE_INTERVAL_MS = 15 * 60_000;
/** Threads requested per mailbox list (one bounded first page each). */
export const RECONCILE_PAGE_THREADS = 100;
/**
 * Candidates queued per pass, newest first. Matches the pending drain's
 * reach (5 batches x 40), so one pass never queues more than one drain
 * can fetch; the rest are re-derived next pass if they still disagree.
 */
export const RECONCILE_MAX_CANDIDATES = 200;
/**
 * How long a queued known-thread candidate is suppressed from re-queueing.
 * Some disagreements do not converge on re-fetch (a partially-trashed
 * thread Gmail lists in Trash while the mapper keeps it in Archive, a
 * boundary estimate distorted by unknown fresh threads): without this,
 * the same ids would burn a threads.get every pass forever and crowd the
 * cap. An hour bounds that to one re-check per hour per thread, at the
 * cost of delaying detection of a second genuine move of the same thread
 * by up to an hour — history/peek remain the fast paths. Suppression
 * applies to unknown ids too: fetching one normally makes it known or
 * pending before the next pass, so it only bites the pathological case
 * (a listed thread the mapper drops, e.g. empty) that would otherwise
 * re-queue every pass.
 */
export const RECONCILE_SUPPRESS_MS = 4 * RECONCILE_INTERVAL_MS;

/** Mailboxes reconciliation lists. Archive has no list; it is diffed by contradiction (see below). */
export type ReconcileMailbox = "inbox" | "sent" | "drafts" | "trash" | "spam";

/**
 * The list call per mailbox. Sent goes through `in:sent`, not the SENT
 * label: the label list skips mail the Gmail website still shows (the
 * same reason full sync and catch-up list Sent this way).
 */
export const RECONCILE_LISTS: readonly {
  mailbox: ReconcileMailbox;
  labelIds?: string[];
  query?: string;
}[] = [
  { mailbox: "inbox", labelIds: ["INBOX"] },
  { mailbox: "sent", query: "in:sent" },
  { mailbox: "trash", labelIds: ["TRASH"] },
  { mailbox: "spam", labelIds: ["SPAM"] },
  { mailbox: "drafts", labelIds: ["DRAFT"] },
];

/**
 * Due check. `lastReconcileAt` is in-memory only (null = not yet this
 * launch; a full sync stamps it, since a full sync already listed every
 * mailbox and gap-reconciled).
 *
 * Never reconciled this launch is due when the persisted `lastSyncedAt`
 * is older than the interval — the app was closed long enough that
 * history had a real gap to miss things in — or when this launch itself
 * is an interval old. The launch-age arm matters: `lastSyncedAt` advances
 * on every successful poll, so "stale lastSyncedAt" alone would never
 * fire again after the first poll of a long-running launch. The stale
 * arm is what keeps a quick restart (dev reload, crash loop) from
 * spending a reconcile burst on every launch: lastSyncedAt is fresh, so
 * the first reconcile waits out the interval from launch. A null
 * lastSyncedAt (no recorded sync) counts as a long gap. Callers only ask
 * after an incremental sync, so a first-ever sync still goes full first.
 */
export function reconcileDue(args: {
  now: number;
  lastReconcileAt: number | null;
  launchedAt: number;
  lastSyncedAt: number | null;
  intervalMs?: number;
}): boolean {
  const interval = args.intervalMs ?? RECONCILE_INTERVAL_MS;
  if (args.lastReconcileAt !== null) return args.now - args.lastReconcileAt >= interval;
  if (args.lastSyncedAt === null || args.now - args.lastSyncedAt >= interval) return true;
  return args.now - args.launchedAt >= interval;
}

export type ReconcileLocalThread = {
  gmailThreadID?: string;
  mailbox: string;
  lastMessageAt?: string;
  forkParentID?: string;
};

export type FreshMailboxList = {
  /** Gmail thread ids, newest first. */
  ids: readonly string[];
  /** The page was the whole list (no next page token). */
  exhausted: boolean;
  /**
   * Oldest last-message time on the fresh page, when the caller knows it
   * from fetched data. Absent: estimated from the local times of the
   * fresh ids already known locally (unknown fresh ids have no local
   * time; if none are known, absence from this list proves nothing).
   */
  oldestAt?: string | number;
};

export type ReconcileReason = "unknown" | "moved" | "absent";

export type ReconcileCandidate = {
  gmailThreadID: string;
  reason: ReconcileReason;
  /** Local mailbox for known candidates; the fresh mailbox for unknown ones. */
  mailbox: string;
  /** Fresh mailbox that contradicted the local one, for `moved`. */
  freshMailbox?: ReconcileMailbox;
};

export type ReconcileResult = {
  /** Capped, newest first: unknown (fresh order), then known by lastMessageAt. */
  candidates: ReconcileCandidate[];
  gmailThreadIDs: string[];
  counts: {
    /** Distinct thread ids across the fresh lists. */
    freshThreads: number;
    /** Pre-cap candidate counts by reason. */
    unknown: number;
    moved: number;
    absent: number;
    total: number;
    /** Candidates the cap dropped; re-derived next pass if still wrong. */
    cappedOut: number;
  };
};

/**
 * Mailbox precedence mirroring mailboxFromLabels in gmailMap.ts: when a
 * thread's labels span mailboxes, the highest rank is the single local
 * mailbox. A fresh list only contradicts the local mailbox when it
 * outranks it — an Inbox thread also listed in Sent (the user replied)
 * or Spam (SPAM+INBOX) is dual membership, not a move, and re-fetching
 * it every pass would never converge.
 */
const MAILBOX_RANK: Record<string, number> = {
  archive: 0,
  drafts: 1,
  sent: 2,
  spam: 3,
  inbox: 4,
  trash: 5,
};

/**
 * The fresh mailbox that proves the local one stale, if any.
 *
 * Trash is special: Gmail lists a thread in Trash when any message is
 * trashed, while the mapper keeps it out of Trash when a live message
 * remains. Fresh Trash membership that is dual-explained (the thread is
 * also on its own mailbox's fresh list) proves nothing. Without that
 * corroboration it counts — that is how an archive/sent/inbox thread
 * trashed elsewhere gets found — and the caller's suppression window
 * bounds the partially-trashed false positives.
 *
 * Local Trash is the mirror case: the Inbox/Sent/Drafts lists exclude
 * trashed mail, so appearing on one proves a live message exists and
 * the thread is no longer all-trashed, even though Trash outranks them.
 * The Spam list includes trashed mail, so it proves no such thing.
 */
function contradictingMailbox(
  localMailbox: string,
  freshIn: ReadonlySet<ReconcileMailbox>,
): ReconcileMailbox | undefined {
  const localRank = MAILBOX_RANK[localMailbox] ?? 0;
  let best: ReconcileMailbox | undefined;
  let bestRank = localRank;
  for (const mailbox of freshIn) {
    if (mailbox === localMailbox) continue;
    if (mailbox === "trash" && freshIn.has(localMailbox as ReconcileMailbox)) continue;
    const rank = MAILBOX_RANK[mailbox] ?? 0;
    if (rank > bestRank) {
      best = mailbox;
      bestRank = rank;
    }
  }
  if (best) return best;
  if (localMailbox === "trash") {
    for (const mailbox of ["inbox", "sent", "drafts"] as const) {
      if (freshIn.has(mailbox)) return mailbox;
    }
  }
  return undefined;
}

function timeOf(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  return Date.parse(value ?? "");
}

/**
 * Diff local conversations against fresh first pages.
 *
 * Candidates, in precedence order:
 * - unknown: a fresh id with no local conversation (missed arrival, or
 *   a move into a listed mailbox from somewhere we never stored).
 * - moved: a known thread a fresh list places in a mailbox that
 *   contradicts its local one (see contradictingMailbox). Archive is
 *   covered here: it has no list of its own, so any fresh membership
 *   contradicts it.
 * - absent: a known thread missing from its own mailbox's fresh list
 *   while newer than that list's oldest entry (it would have been on
 *   page one if it were still there), or the list is exhausted.
 *   Older than the window is not a candidate: absence is expected.
 *
 * Excluded: ids already pending (queued for fetch), fork rows (a fork
 * shares its parent's Gmail thread; the parent row speaks for it), rows
 * with no gmailThreadID, and suppressed ids (recently reconciled; see
 * RECONCILE_SUPPRESS_MS). A mailbox with no fresh list is not
 * diffed for absence, and a list whose oldest-entry boundary cannot be
 * established yields no absent candidates.
 */
export function reconcileCandidates(args: {
  local: readonly ReconcileLocalThread[];
  fresh: Partial<Record<ReconcileMailbox, FreshMailboxList>>;
  pendingIDs?: ReadonlySet<string>;
  suppressIDs?: ReadonlySet<string>;
  maxCandidates?: number;
}): ReconcileResult {
  const cap = Math.max(0, args.maxCandidates ?? RECONCILE_MAX_CANDIDATES);
  const pending = args.pendingIDs ?? new Set<string>();
  const suppress = args.suppressIDs ?? new Set<string>();

  // One row per Gmail thread. A non-fork row wins over a fork row for
  // the same id; a fork-only id is known (not unknown) but never a
  // candidate itself.
  const localByID = new Map<string, ReconcileLocalThread>();
  for (const thread of args.local) {
    const id = thread.gmailThreadID;
    if (!id) continue;
    const existing = localByID.get(id);
    if (!existing || (existing.forkParentID && !thread.forkParentID)) localByID.set(id, thread);
  }

  // Fresh membership per id, plus each id's best (newest) fresh position
  // for ordering unknowns, and each list's oldest-entry boundary.
  const freshIn = new Map<string, Set<ReconcileMailbox>>();
  const freshPosition = new Map<string, number>();
  const freshSets = new Map<ReconcileMailbox, Set<string>>();
  const oldestAt = new Map<ReconcileMailbox, number>();
  for (const [mailbox, list] of Object.entries(args.fresh) as [ReconcileMailbox, FreshMailboxList][]) {
    if (!list) continue;
    const set = new Set<string>();
    freshSets.set(mailbox, set);
    let oldest = timeOf(list.oldestAt);
    list.ids.forEach((id, index) => {
      if (!id) return;
      set.add(id);
      let membership = freshIn.get(id);
      if (!membership) freshIn.set(id, (membership = new Set()));
      membership.add(mailbox);
      const position = freshPosition.get(id);
      if (position === undefined || index < position) freshPosition.set(id, index);
      if (!Number.isFinite(oldest)) {
        const at = timeOf(localByID.get(id)?.lastMessageAt);
        if (Number.isFinite(at)) oldest = at;
      } else if (list.oldestAt === undefined) {
        const at = timeOf(localByID.get(id)?.lastMessageAt);
        if (Number.isFinite(at) && at < oldest) oldest = at;
      }
    });
    if (Number.isFinite(oldest)) oldestAt.set(mailbox, oldest);
  }

  const unknown: ReconcileCandidate[] = [];
  for (const [id, membership] of freshIn) {
    if (localByID.has(id) || pending.has(id) || suppress.has(id)) continue;
    // Report the highest-ranking fresh mailbox: that is where the
    // fetched thread will most likely land.
    let mailbox: ReconcileMailbox | undefined;
    for (const candidate of membership) {
      if (!mailbox || (MAILBOX_RANK[candidate] ?? 0) > (MAILBOX_RANK[mailbox] ?? 0)) mailbox = candidate;
    }
    unknown.push({ gmailThreadID: id, reason: "unknown", mailbox: mailbox ?? "inbox" });
  }
  unknown.sort(
    (a, b) =>
      (freshPosition.get(a.gmailThreadID) ?? 0) - (freshPosition.get(b.gmailThreadID) ?? 0) ||
      a.gmailThreadID.localeCompare(b.gmailThreadID),
  );

  const known: (ReconcileCandidate & { at: number })[] = [];
  for (const [id, thread] of localByID) {
    if (thread.forkParentID || pending.has(id) || suppress.has(id)) continue;
    const membership = freshIn.get(id) ?? new Set<ReconcileMailbox>();
    const at = timeOf(thread.lastMessageAt);
    const movedTo = contradictingMailbox(thread.mailbox, membership);
    if (movedTo) {
      known.push({ gmailThreadID: id, reason: "moved", mailbox: thread.mailbox, freshMailbox: movedTo, at });
      continue;
    }
    const ownList = freshSets.get(thread.mailbox as ReconcileMailbox);
    if (!ownList || ownList.has(id)) continue;
    const list = args.fresh[thread.mailbox as ReconcileMailbox];
    if (!list) continue;
    if (!list.exhausted) {
      const oldest = oldestAt.get(thread.mailbox as ReconcileMailbox);
      // Without a trustworthy boundary, absence proves nothing.
      if (oldest === undefined || !Number.isFinite(at) || at <= oldest) continue;
    }
    known.push({ gmailThreadID: id, reason: "absent", mailbox: thread.mailbox, at });
  }
  known.sort(
    (a, b) =>
      (Number.isFinite(b.at) ? b.at : -Infinity) - (Number.isFinite(a.at) ? a.at : -Infinity) ||
      a.gmailThreadID.localeCompare(b.gmailThreadID),
  );

  const moved = known.filter((candidate) => candidate.reason === "moved").length;
  const absent = known.length - moved;
  const ordered: ReconcileCandidate[] = [
    ...unknown,
    ...known.map(({ at: _at, ...candidate }) => candidate),
  ];
  const candidates = ordered.slice(0, cap);
  return {
    candidates,
    gmailThreadIDs: candidates.map((candidate) => candidate.gmailThreadID),
    counts: {
      freshThreads: freshIn.size,
      unknown: unknown.length,
      moved,
      absent,
      total: ordered.length,
      cappedOut: ordered.length - candidates.length,
    },
  };
}
