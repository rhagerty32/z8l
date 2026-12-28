import assert from "node:assert/strict";
import test from "node:test";
import {
  decidePoll,
  fallbackPollMs,
  FALLBACK_POLL_BACKGROUND_MS,
  FALLBACK_POLL_FOCUSED_MS,
  FALLBACK_POLL_MAX_MS,
  FOCUS_POLL_DEBOUNCE_MS,
  historyExpiredRecovery,
  incrementalSyncWork,
  newInboxPrefetchIDs,
} from "./syncPace.js";

test("a focused window polls every 30 s; a background window stays at 120 s", () => {
  assert.equal(FALLBACK_POLL_FOCUSED_MS, 30_000);
  assert.equal(FALLBACK_POLL_BACKGROUND_MS, 120_000);
  assert.equal(fallbackPollMs(true), 30_000);
  assert.equal(fallbackPollMs(false), 120_000);
});

test("focus while a sync is running queues a follow-up instead of dropping the check", () => {
  assert.equal(
    decidePoll({ reason: "focus", syncing: true, now: 10_000, lastFocusPollAt: 0 }),
    "queue",
  );
  assert.equal(
    decidePoll({ reason: "timer", syncing: true, now: 10_000, lastFocusPollAt: 0 }),
    "queue",
  );
});

test("rapid focus switches debounce so Gmail is not spammed", () => {
  assert.equal(
    decidePoll({
      reason: "focus",
      syncing: false,
      now: 1_000,
      lastFocusPollAt: 1_000 - FOCUS_POLL_DEBOUNCE_MS + 10,
    }),
    "skip",
  );
  assert.equal(
    decidePoll({
      reason: "focus",
      syncing: false,
      now: 10_000,
      lastFocusPollAt: 10_000 - FOCUS_POLL_DEBOUNCE_MS,
    }),
    "run",
  );
});

test("wake, unlock, and online polls run even inside the focus debounce window", () => {
  for (const reason of ["wake", "unlock", "online"] as const) {
    assert.equal(
      decidePoll({ reason, syncing: false, now: 1_000, lastFocusPollAt: 900 }),
      "run",
    );
  }
});

test("push and ordinary incremental syncs skip the catch-up walk", () => {
  const idle = incrementalSyncWork({
    didFull: false,
    peekDue: false,
    catchUpTokens: false,
    mailboxChanged: false,
    userVisible: false,
  });
  assert.deepEqual(idle, {
    continueCatchUp: false,
    restartCatchUp: false,
    peek: false,
    refreshLabelCounts: false,
  });
});

test("label counts refresh when history changed mail, on a manual check, or on the peek", () => {
  assert.equal(
    incrementalSyncWork({
      didFull: false,
      peekDue: false,
      catchUpTokens: false,
      mailboxChanged: true,
      userVisible: false,
    }).refreshLabelCounts,
    true,
  );
  assert.equal(
    incrementalSyncWork({
      didFull: false,
      peekDue: false,
      catchUpTokens: false,
      mailboxChanged: false,
      userVisible: true,
    }).refreshLabelCounts,
    true,
  );
  const peek = incrementalSyncWork({
    didFull: false,
    peekDue: true,
    catchUpTokens: false,
    mailboxChanged: false,
    userVisible: false,
  });
  assert.equal(peek.restartCatchUp, true);
  assert.equal(peek.peek, true);
  assert.equal(peek.refreshLabelCounts, true);
});

test("an unfinished catch-up continues without restarting the full walk", () => {
  const work = incrementalSyncWork({
    didFull: false,
    peekDue: false,
    catchUpTokens: true,
    mailboxChanged: false,
    userVisible: false,
  });
  assert.equal(work.continueCatchUp, true);
  assert.equal(work.restartCatchUp, false);
});

test("a refused full resync after history expired still catch-up and peek", () => {
  assert.deepEqual(historyExpiredRecovery(true), { fullResync: true, catchUp: true, peek: false });
  assert.deepEqual(historyExpiredRecovery(false), { fullResync: false, catchUp: true, peek: true });
});

test("newly arrived Inbox threads prefetch before older background warming", () => {
  const known = new Set(["old"]);
  assert.deepEqual(
    newInboxPrefetchIDs(
      [
        { id: "old", mailbox: "inbox", lastMessageAt: "2026-01-03T00:00:00Z" },
        { id: "sent", mailbox: "sent", lastMessageAt: "2026-01-04T00:00:00Z" },
        { id: "fresh-b", mailbox: "inbox", lastMessageAt: "2026-01-02T00:00:00Z" },
        { id: "fresh-a", mailbox: "inbox", lastMessageAt: "2026-01-05T00:00:00Z" },
        { id: "fork", mailbox: "inbox", lastMessageAt: "2026-01-06T00:00:00Z", forkParentID: "old" },
      ],
      known,
    ),
    ["fresh-a", "fresh-b"],
  );
});

test("consecutive failures back the fallback poll off to a ceiling", () => {
  assert.equal(fallbackPollMs(true, 0), 30_000);
  assert.equal(fallbackPollMs(true, 1), 60_000);
  assert.equal(fallbackPollMs(true, 2), 120_000);
  assert.equal(fallbackPollMs(true, 3), 240_000);
  assert.equal(fallbackPollMs(true, 4), 480_000);
  assert.equal(fallbackPollMs(true, 5), FALLBACK_POLL_MAX_MS);
  assert.equal(fallbackPollMs(true, 50), FALLBACK_POLL_MAX_MS);
  assert.equal(fallbackPollMs(false, 1), 240_000);
  assert.equal(fallbackPollMs(false, 3), FALLBACK_POLL_MAX_MS);
});
