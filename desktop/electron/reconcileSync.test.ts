import assert from "node:assert/strict";
import test from "node:test";
import {
  reconcileCandidates,
  reconcileDue,
  RECONCILE_INTERVAL_MS,
  RECONCILE_LISTS,
  RECONCILE_MAX_CANDIDATES,
  RECONCILE_PAGE_THREADS,
  type FreshMailboxList,
  type ReconcileLocalThread,
} from "./reconcileSync.js";

const MIN = 60_000;
const NOW = Date.parse("2026-12-25T12:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * MIN).toISOString();
const local = (
  gmailThreadID: string | undefined,
  mailbox: string,
  minutesAgo = 10,
  extra: Partial<ReconcileLocalThread> = {},
): ReconcileLocalThread => ({ gmailThreadID, mailbox, lastMessageAt: at(minutesAgo), ...extra });
const page = (ids: string[], exhausted = false, oldestAt?: string): FreshMailboxList => ({
  ids,
  exhausted,
  ...(oldestAt ? { oldestAt } : {}),
});

// --- due check -----------------------------------------------------------

test("due: never this launch, last sync older than the interval (long gap)", () => {
  assert.equal(
    reconcileDue({ now: NOW, lastReconcileAt: null, launchedAt: NOW, lastSyncedAt: NOW - RECONCILE_INTERVAL_MS }),
    true,
  );
  assert.equal(reconcileDue({ now: NOW, lastReconcileAt: null, launchedAt: NOW, lastSyncedAt: null }), true);
});

test("due: quick restart with a fresh lastSyncedAt waits out the interval from launch", () => {
  const launchedAt = NOW - 2 * MIN;
  assert.equal(reconcileDue({ now: NOW, lastReconcileAt: null, launchedAt, lastSyncedAt: NOW - MIN }), false);
  // lastSyncedAt keeps advancing with each poll; launch age is the arm
  // that eventually fires.
  assert.equal(
    reconcileDue({
      now: launchedAt + RECONCILE_INTERVAL_MS,
      lastReconcileAt: null,
      launchedAt,
      lastSyncedAt: launchedAt + RECONCILE_INTERVAL_MS - MIN,
    }),
    true,
  );
});

test("due: interval since the last reconcile, including a long gap", () => {
  assert.equal(
    reconcileDue({ now: NOW, lastReconcileAt: NOW - RECONCILE_INTERVAL_MS + 1, launchedAt: 0, lastSyncedAt: NOW }),
    false,
  );
  assert.equal(
    reconcileDue({ now: NOW, lastReconcileAt: NOW - RECONCILE_INTERVAL_MS, launchedAt: 0, lastSyncedAt: NOW }),
    true,
  );
  assert.equal(reconcileDue({ now: NOW, lastReconcileAt: NOW - 24 * 60 * MIN, launchedAt: 0, lastSyncedAt: NOW }), true);
  // Clock skew backwards never makes it due.
  assert.equal(reconcileDue({ now: NOW, lastReconcileAt: NOW + MIN, launchedAt: NOW, lastSyncedAt: NOW }), false);
});

// --- unknown -------------------------------------------------------------

test("unknown fresh ids are candidates, newest fresh position first, deduped across lists", () => {
  const result = reconcileCandidates({
    local: [local("known", "inbox", 5)],
    fresh: {
      inbox: page(["new-a", "known", "new-b", "new-a"]),
      sent: page(["new-b", "new-c"]),
      trash: page([]),
    },
  });
  assert.deepEqual(result.gmailThreadIDs, ["new-a", "new-b", "new-c"]);
  assert.deepEqual(result.counts, { freshThreads: 4, unknown: 3, moved: 0, absent: 0, total: 3, cappedOut: 0 });
  // new-b is in Inbox and Sent; Inbox outranks Sent for the report.
  assert.equal(result.candidates[1]?.mailbox, "inbox");
});

test("unknown ids in trash/spam/drafts are candidates too (missed moves into listed mailboxes)", () => {
  const result = reconcileCandidates({
    local: [],
    fresh: { trash: page(["t1"]), spam: page(["s1"]), drafts: page(["d1"]) },
  });
  assert.deepEqual(result.gmailThreadIDs.sort(), ["d1", "s1", "t1"]);
  assert.equal(result.counts.unknown, 3);
});

// --- moved ---------------------------------------------------------------

test("moved: fresh mailbox contradicting the local one", () => {
  const result = reconcileCandidates({
    local: [
      local("arch-to-inbox", "archive", 30),
      local("sent-to-inbox", "sent", 20),
      local("inbox-to-trash", "inbox", 10),
      local("draft-to-sent", "drafts", 40),
      local("spam-to-inbox", "spam", 50),
    ],
    fresh: {
      inbox: page(["arch-to-inbox", "sent-to-inbox", "spam-to-inbox"]),
      sent: page(["draft-to-sent"]),
      trash: page(["inbox-to-trash"]),
      spam: page(["spam-to-inbox"]),
      drafts: page([]),
    },
  });
  assert.equal(result.counts.moved, 5);
  const byID = new Map(result.candidates.map((c) => [c.gmailThreadID, c]));
  assert.equal(byID.get("arch-to-inbox")?.freshMailbox, "inbox");
  assert.equal(byID.get("inbox-to-trash")?.freshMailbox, "trash");
  assert.equal(byID.get("draft-to-sent")?.freshMailbox, "sent");
  // Newest local thread first among known candidates.
  assert.deepEqual(result.gmailThreadIDs, [
    "inbox-to-trash",
    "sent-to-inbox",
    "arch-to-inbox",
    "draft-to-sent",
    "spam-to-inbox",
  ]);
});

test("moved: archive thread appearing in any fresh list contradicts archive", () => {
  const result = reconcileCandidates({
    local: [local("a1", "archive", 10), local("a2", "archive", 20), local("a3", "archive", 30)],
    fresh: { sent: page(["a1"]), drafts: page(["a2"]), trash: page(["a3"]) },
  });
  assert.equal(result.counts.moved, 3);
  assert.equal(result.counts.absent, 0, "archive has no list, so absence never applies to it");
});

test("dual membership is not a move: inbox+sent, inbox+spam, inbox+partial-trash", () => {
  const result = reconcileCandidates({
    local: [local("replied", "inbox", 5), local("spammy", "inbox", 6), local("part-trashed", "inbox", 7)],
    fresh: {
      inbox: page(["replied", "spammy", "part-trashed"]),
      sent: page(["replied"]),
      spam: page(["spammy"]),
      trash: page(["part-trashed"]),
    },
  });
  assert.deepEqual(result.gmailThreadIDs, []);
  assert.equal(result.counts.total, 0);
});

test("local trash appearing in inbox/sent/drafts is a move; spam list proves nothing", () => {
  const result = reconcileCandidates({
    local: [
      local("untrashed-inbox", "trash", 10),
      local("untrashed-sent", "trash", 20),
      local("still-trash", "trash", 30),
    ],
    fresh: {
      inbox: page(["untrashed-inbox"]),
      sent: page(["untrashed-sent"]),
      spam: page(["still-trash"]),
      trash: page(["untrashed-inbox", "untrashed-sent", "still-trash"]),
    },
  });
  assert.deepEqual(result.gmailThreadIDs.sort(), ["untrashed-inbox", "untrashed-sent"]);
  assert.equal(result.counts.moved, 2);
});

// --- absent --------------------------------------------------------------

test("absent: newer than the fresh window is a candidate, older is not", () => {
  const result = reconcileCandidates({
    local: [
      local("gone", "inbox", 10),
      local("older", "inbox", 500),
      local("present", "inbox", 20),
      local("x", "inbox", 60),
      local("boundary", "inbox", 60),
    ],
    fresh: { inbox: page(["present", "x"], false, at(60)) },
  });
  // "boundary" sits exactly at the oldest fresh entry: not newer, no proof.
  assert.deepEqual(result.gmailThreadIDs, ["gone"]);
  assert.equal(result.counts.absent, 1);
});

test("absent: exhausted list makes any absent local thread a candidate, however old", () => {
  const result = reconcileCandidates({
    local: [local("ancient", "spam", 100_000), local("present", "spam", 10)],
    fresh: { spam: page(["present"], true) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["ancient"]);
  assert.equal(result.candidates[0]?.reason, "absent");
});

test("absent: boundary estimated from known fresh threads when oldestAt is not supplied", () => {
  const result = reconcileCandidates({
    local: [
      local("gone", "inbox", 10),
      local("older", "inbox", 500),
      local("fresh-new", "inbox", 30),
      local("fresh-old", "inbox", 120),
    ],
    fresh: { inbox: page(["fresh-new", "fresh-old"]) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["gone"]);
});

test("absent: no boundary (all fresh ids unknown, list not exhausted) proves nothing", () => {
  const result = reconcileCandidates({
    local: [local("maybe-gone", "inbox", 10)],
    fresh: { inbox: page(["stranger-1", "stranger-2"]) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["stranger-1", "stranger-2"]);
  assert.equal(result.counts.absent, 0);
});

test("absent: a mailbox that was not listed is not diffed", () => {
  const result = reconcileCandidates({
    local: [local("in-trash", "trash", 10), local("in-inbox", "inbox", 10)],
    fresh: { inbox: page([], true) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["in-inbox"]);
});

test("moved takes precedence over absent for the same thread", () => {
  const result = reconcileCandidates({
    local: [local("moved-and-absent", "inbox", 10), local("other", "inbox", 60)],
    fresh: { inbox: page(["other"], false, at(60)), trash: page(["moved-and-absent"]) },
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]?.reason, "moved");
  assert.equal(result.counts.absent, 0);
});

// --- exclusions ----------------------------------------------------------

test("pending, fork, and id-less rows are excluded; fork-only ids are known, not unknown", () => {
  const result = reconcileCandidates({
    local: [
      local("pending-unknown-target", "archive", 10),
      local("fork-only", "archive", 10, { forkParentID: "parent-1" }),
      local(undefined, "inbox", 10),
      local("real", "archive", 10),
    ],
    fresh: { inbox: page(["pending-unknown-target", "fork-only", "real", "queued"]) },
    pendingIDs: new Set(["pending-unknown-target", "queued"]),
  });
  assert.deepEqual(result.gmailThreadIDs, ["real"]);
});

test("a non-fork row speaks for an id that also has a fork row", () => {
  const result = reconcileCandidates({
    local: [
      local("shared", "archive", 10, { forkParentID: "parent-1" }),
      local("shared", "archive", 10),
    ],
    fresh: { inbox: page(["shared"]) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["shared"]);
  assert.equal(result.candidates[0]?.reason, "moved");
});

test("suppression excludes recently reconciled candidates, known and unknown", () => {
  const result = reconcileCandidates({
    local: [local("part-trashed-archive", "archive", 10), local("gone", "inbox", 10), local("x", "inbox", 60)],
    fresh: { trash: page(["part-trashed-archive", "brand-new"]), inbox: page(["x"], false, at(60)) },
    suppressIDs: new Set(["part-trashed-archive", "gone", "brand-new"]),
  });
  assert.deepEqual(result.gmailThreadIDs, []);
  assert.equal(result.counts.unknown, 0);
  assert.equal(result.counts.moved, 0);
  assert.equal(result.counts.absent, 0);
});

// --- cap / ordering / counts ---------------------------------------------

test("cap keeps newest first and reports cappedOut; counts are pre-cap", () => {
  const freshIDs = Array.from({ length: 10 }, (_, i) => `new-${i}`);
  const result = reconcileCandidates({
    local: [local("gone-new", "inbox", 5), local("gone-old", "inbox", 50)],
    fresh: { inbox: page(freshIDs, false, at(60)) },
    maxCandidates: 4,
  });
  assert.deepEqual(result.gmailThreadIDs, ["new-0", "new-1", "new-2", "new-3"]);
  assert.deepEqual(result.counts, { freshThreads: 10, unknown: 10, moved: 0, absent: 2, total: 12, cappedOut: 8 });
});

test("known candidates sort newest first across moved and absent", () => {
  const result = reconcileCandidates({
    local: [
      local("absent-old", "inbox", 90),
      local("moved-new", "archive", 5),
      local("absent-mid", "inbox", 30),
      local("x", "inbox", 120),
    ],
    fresh: { inbox: page(["x"], false, at(120)), sent: page(["moved-new"]) },
  });
  assert.deepEqual(result.gmailThreadIDs, ["moved-new", "absent-mid", "absent-old"]);
});

test("no disagreement, no candidates", () => {
  const result = reconcileCandidates({
    local: [local("a", "inbox", 5), local("b", "sent", 6), local("c", "archive", 7)],
    fresh: { inbox: page(["a"]), sent: page(["b"]), trash: page([]), spam: page([]), drafts: page([]) },
  });
  assert.deepEqual(result.gmailThreadIDs, []);
  assert.deepEqual(result.counts, { freshThreads: 2, unknown: 0, moved: 0, absent: 0, total: 0, cappedOut: 0 });
});

test("constants: five lists, sent via in:sent, bounded page and cap", () => {
  assert.deepEqual(
    RECONCILE_LISTS.map((list) => list.mailbox),
    ["inbox", "sent", "trash", "spam", "drafts"],
  );
  assert.equal(RECONCILE_LISTS.find((list) => list.mailbox === "sent")?.query, "in:sent");
  assert.equal(RECONCILE_LISTS.find((list) => list.mailbox === "inbox")?.labelIds?.[0], "INBOX");
  assert.equal(RECONCILE_PAGE_THREADS, 100);
  assert.equal(RECONCILE_MAX_CANDIDATES, 200);
  assert.equal(RECONCILE_INTERVAL_MS, 15 * MIN);
});
