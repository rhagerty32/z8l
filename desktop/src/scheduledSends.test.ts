import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  },
});

const {
  clearPendingScheduleKey,
  conversationHasScheduled,
  conversationIsOnlyScheduled,
  messageIsScheduled,
  pendingScheduleKey,
  scheduledFailureFromRecord,
} = await import("./scheduledSends.ts");

test("ordinary drafts are not scheduled sends", () => {
  assert.equal(messageIsScheduled({ isDraft: true }), false);
  assert.equal(messageIsScheduled({ isDraft: true, scheduledAt: undefined }), false);
  assert.equal(messageIsScheduled({ scheduledAt: "2026-12-10T18:00:00Z" }), true);
  assert.equal(messageIsScheduled({ isDraft: true, scheduledAt: "2026-12-10T18:00:00Z" }), true);
});

test("the Scheduled list only includes threads that actually have a send time", () => {
  const draftOnly = [{ isDraft: true }];
  const scheduledDraft = [{ isDraft: true, scheduledAt: "2026-12-10T18:00:00Z" }];
  const mixed = [{ id: "sent" }, { isDraft: true }];

  assert.equal(conversationHasScheduled("c-draft", draftOnly), false);
  assert.equal(conversationIsOnlyScheduled(draftOnly), false);
  assert.equal(conversationHasScheduled("c-sched", scheduledDraft), true);
  assert.equal(conversationIsOnlyScheduled(scheduledDraft), true);
  assert.equal(conversationHasScheduled("c-mixed", mixed), false);
  assert.equal(conversationIsOnlyScheduled(mixed), false);
});

test("a pending schedule key is stable across retries until cleared", () => {
  const fingerprint = "reply:t1:2026-12-21T08:00:00Z:hello";
  const first = pendingScheduleKey(fingerprint);
  assert.equal(pendingScheduleKey(fingerprint), first, "retry reuses the key, worker replays");
  assert.notEqual(pendingScheduleKey("reply:t1:2026-12-22T08:00:00Z:hello"), first);
  clearPendingScheduleKey(fingerprint);
  assert.notEqual(pendingScheduleKey(fingerprint), first, "success clears it; a new schedule is a new key");
});

test("worker failure records surface a reason", () => {
  assert.equal(scheduledFailureFromRecord(null), null);
  assert.equal(scheduledFailureFromRecord({ state: "scheduled" }), null);
  assert.equal(
    scheduledFailureFromRecord({ state: "failed", failure: { reason: "gmail_404", at: 1 } }),
    "gmail_404",
  );
  assert.equal(scheduledFailureFromRecord({ state: "failed" }), "send_failed");
});
