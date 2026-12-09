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
  conversationHasScheduled,
  conversationIsOnlyScheduled,
  messageIsScheduled,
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
