import assert from "node:assert/strict";
import test from "node:test";

const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => void mem.set(key, value),
    removeItem: (key: string) => void mem.delete(key),
  },
});

const review = await import("./reviewWindow.ts");
const { createReviewActions } = await import("./reviewActions.ts");
const { reviewBannerModel, runBannerAction, bannerCountdown } = await import("./reviewBanner.ts");

type Send = Parameters<typeof review.upsertReviewedSend>[0];

function seedSend(patch: Partial<Send> = {}): Send {
  review.resetReviewWindowForTests();
  const send: Send = {
    id: "s1",
    accountId: "ryan@z8l.app",
    conversationId: "c1",
    scheduledMessageId: "m1",
    scheduleId: "sched-1",
    subject: "Q3 pricing update",
    reviewerEmails: ["ada@firm.test"],
    previewMessageIds: [],
    previewThreadIds: ["t1"],
    version: 1,
    sendAt: "2026-12-07T23:44:00.000Z",
    delay: 60,
    state: "pending_review",
    createdAt: "2026-12-07T22:44:00.000Z",
    events: [],
    ...patch,
  };
  review.upsertReviewedSend(send);
  return send;
}

const current = () => review.listReviewedSends().find((item) => item.id === "s1")!;

function fakeDeps(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const deps = {
    real: () => true,
    patchScheduledMail: async (payload: { scheduleId: string; patch: Record<string, unknown> }) => {
      calls.push(`patch:${JSON.stringify(payload.patch)}`);
    },
    cancelScheduledMail: async () => {
      calls.push("cancel");
    },
    getScheduledMail: async () => ({ state: "scheduled" }),
    sendReviewerNote: async () => {
      calls.push("note");
    },
    removeScheduledSend: (id: string) => {
      calls.push(`remove:${id}`);
    },
    ...overrides,
  };
  return { deps, calls };
}

test("every banner button maps to a handler", () => {
  const hits: string[] = [];
  const handler = (name: string) => (id: string) => void hits.push(`${name}:${id}`);
  const handlers = {
    sendNow: handler("sendNow"),
    toggleHold: handler("toggleHold"),
    edit: handler("edit"),
    askCancel: handler("askCancel"),
    retry: handler("retry"),
    dismiss: handler("dismiss"),
  };
  for (const id of ["send_now", "hold", "release", "edit", "cancel", "retry", "dismiss"] as const) {
    runBannerAction(id, "s1", handlers);
  }
  assert.deepEqual(hits, [
    "sendNow:s1",
    "toggleHold:s1",
    "toggleHold:s1",
    "edit:s1",
    "askCancel:s1",
    "retry:s1",
    "dismiss:s1",
  ]);
});

test("banner shows what is pending, the countdown, then actions by state", () => {
  const now = Date.parse("2026-12-07T22:44:00.000Z");
  const pending = reviewBannerModel(seedSend(), now, "America/Denver", null);
  assert.equal(pending.kicker, "In review");
  assert.equal(pending.countdown, "1h 0m");
  assert.deepEqual(pending.actions.map((item) => `${item.id}:${item.variant}`), [
    "send_now:primary",
    "hold:secondary",
    "edit:ghost",
    "cancel:ghost",
    "dismiss:icon",
  ]);
  assert.match(pending.detail ?? "", /4:44 PM MT/);

  const held = reviewBannerModel(seedSend({ state: "on_hold" }), now, "America/Denver", null);
  assert.equal(held.kicker, "On hold");
  assert.equal(held.countdown, null);
  assert.deepEqual(held.actions.slice(0, 2).map((item) => item.id), ["release", "send_now"]);

  const failed = reviewBannerModel(seedSend({ state: "failed", scheduleId: undefined }), now, "America/Denver", null);
  assert.deepEqual(failed.actions.map((item) => item.id), ["retry", "edit", "cancel", "dismiss"]);

  const busy = reviewBannerModel(seedSend(), now, "America/Denver", "hold");
  assert.equal(busy.actions.find((item) => item.id === "hold")?.busy, true);
  assert.equal(busy.actions.filter((item) => item.id !== "dismiss").every((item) => item.disabled), true);
  assert.equal(busy.actions.find((item) => item.id === "dismiss")?.disabled, false);

  assert.equal(bannerCountdown(new Date(now + 125_000).toISOString(), now), "2:05");
});

test("send now releases the worker copy, then marks the send sent", async () => {
  seedSend();
  const { deps, calls } = fakeDeps();
  await createReviewActions(deps).sendNow("s1");
  assert.deepEqual(calls, ['patch:{"releaseNow":true,"state":"scheduled"}', "remove:m1"]);
  assert.equal(current().state, "sent");
  assert.equal(review.reviewBusy("s1"), null);
});

test("send now without a worker schedule fails loudly instead of pretending it sent", async () => {
  seedSend({ scheduleId: undefined });
  const { deps, calls } = fakeDeps();
  await createReviewActions(deps).sendNow("s1");
  assert.deepEqual(calls, []);
  assert.equal(current().state, "failed");
  assert.match(current().error ?? "", /not scheduled yet/);
});

test("send now failure leaves a retryable failed state", async () => {
  seedSend();
  const { deps } = fakeDeps({
    patchScheduledMail: async () => {
      throw new Error("Worker unreachable");
    },
  });
  await createReviewActions(deps).sendNow("s1");
  assert.equal(current().state, "failed");
  assert.equal(current().error, "Worker unreachable");
});

test("cancel stops the worker before the banner says cancelled, then notes reviewers", async () => {
  seedSend();
  const order: string[] = [];
  const { deps, calls } = fakeDeps({
    cancelScheduledMail: async () => {
      order.push(`cancel while ${current().state}`);
    },
  });
  await createReviewActions(deps).cancel("s1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["cancel while pending_review"]);
  assert.equal(current().state, "cancelled");
  assert.deepEqual(calls, ["remove:m1", "note"]);
});

test("a failed cancel keeps the send scheduled and says so", async () => {
  seedSend();
  const { deps, calls } = fakeDeps({
    cancelScheduledMail: async () => {
      throw new Error("offline");
    },
  });
  await createReviewActions(deps).cancel("s1");
  assert.equal(current().state, "pending_review");
  assert.deepEqual(calls, []);
  assert.equal(review.reviewBusy("s1"), null);
});

test("hold and release patch the worker, and a failed hold rolls back", async () => {
  seedSend();
  const { deps, calls } = fakeDeps();
  const actions = createReviewActions(deps);
  await actions.toggleHold("s1");
  assert.equal(current().state, "on_hold");
  await actions.toggleHold("s1");
  assert.equal(current().state, "pending_review");
  assert.deepEqual(calls, ['patch:{"state":"on_hold"}', 'patch:{"state":"scheduled"}']);

  const failing = createReviewActions(
    fakeDeps({
      patchScheduledMail: async () => {
        throw new Error("nope");
      },
    }).deps,
  );
  await failing.toggleHold("s1");
  assert.equal(current().state, "pending_review");
});

test("a worker read that started before a click cannot undo it", async () => {
  seedSend();
  let release: (value: Record<string, unknown>) => void = () => undefined;
  const { deps } = fakeDeps({
    getScheduledMail: () =>
      new Promise<Record<string, unknown>>((resolve) => {
        release = resolve;
      }),
  });
  const actions = createReviewActions(deps);
  const sync = actions.syncFromWorker();
  await actions.toggleHold("s1");
  release({ state: "scheduled", sendEarlyVotes: [] });
  await sync;
  assert.equal(current().state, "on_hold");
});

test("buttons find the draft after Gmail sync re-keys it", () => {
  const send = seedSend();
  const messages = { c1: [{ id: "gmail-77", isDraft: true, scheduledAt: send.sendAt }] };
  assert.equal(review.locateReviewedDraft(send, messages)?.message.id, "gmail-77");
  assert.equal(review.locateReviewedDraft(send, { c9: [{ id: "m1" }] })?.conversationId, "c9");
  assert.equal(review.locateReviewedDraft(send, { c1: [] }), null);
  assert.equal(review.repointReviewedSends("m1", "gmail-77", "c2"), true);
  assert.equal(current().scheduledMessageId, "gmail-77");
  assert.equal(current().conversationId, "c2");
  assert.equal(review.repointReviewedSends("missing", "x", "y"), false);
});
