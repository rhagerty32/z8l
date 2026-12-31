import assert from "node:assert/strict";
import test from "node:test";
import {
  TOAST_CAP,
  TOAST_MS,
  dismissActionToast,
  updateActionToast,
  getActionToasts,
  getToastAnnouncement,
  pauseActionToasts,
  patchActionToast,
  pushActionToast,
  resetActionToasts,
  resumeActionToasts,
  sweepActionToasts,
  toastAnnouncement,
  toastCopy,
} from "./actionToast.ts";

test("toast copy names the verb and the count", () => {
  assert.equal(toastCopy("Archived", 1), "Archived");
  assert.equal(toastCopy("Archived", 3), "Archived 3");
  assert.equal(toastAnnouncement("Trashed", 2, true), "Trashed 2. Undo.");
  assert.equal(toastAnnouncement("Sent", 1, true), "Sent. Undo.");
});

test("the stack caps at the newest toasts", () => {
  resetActionToasts();
  for (let i = 1; i <= TOAST_CAP + 2; i += 1) {
    pushActionToast({ id: `t${i}`, verb: `Did ${i}`, count: i }, 0);
  }
  const visible = getActionToasts();
  assert.equal(visible.length, TOAST_CAP);
  assert.deepEqual(
    visible.map((toast) => toast.id),
    ["t3", "t4", "t5"],
  );
  assert.equal(visible.at(-1)?.verb, "Did 5");
});

test("hover pause holds the timer, then it dismisses from the remaining time", () => {
  resetActionToasts();
  pushActionToast({ id: "hold", verb: "Snoozed" }, 1_000);
  pauseActionToasts(1_000 + 1_000);
  assert.equal(sweepActionToasts(1_000 + TOAST_MS + 10_000), false);
  assert.equal(getActionToasts().length, 1);
  resumeActionToasts(20_000);
  const remaining = TOAST_MS - 1_000;
  assert.equal(sweepActionToasts(20_000 + remaining - 1), false);
  assert.equal(sweepActionToasts(20_000 + remaining), true);
  assert.deepEqual(getActionToasts(), []);
});

test("a notice with no undo still leaves while the pointer is holding Undo", () => {
  resetActionToasts();
  pushActionToast({ id: "undo", verb: "Archived" }, 1_000);
  pushActionToast({ id: "note", verb: "Unsubscribed from Frontier Airlines", undoable: false }, 1_000);
  pauseActionToasts(1_000);
  assert.equal(sweepActionToasts(1_000 + TOAST_MS), true);
  assert.deepEqual(getActionToasts().map((toast) => toast.id), ["undo"]);
  assert.equal(sweepActionToasts(1_000 + TOAST_MS + 10_000), false);
});

test("a busy toast stays until it is dismissed", () => {
  resetActionToasts();
  pushActionToast({ id: "refresh", verb: "Checking for mail", undoable: false, tone: "busy" }, 0);
  assert.equal(sweepActionToasts(TOAST_MS * 20), false);
  assert.deepEqual(
    getActionToasts().map((toast) => ({ id: toast.id, verb: toast.verb, tone: toast.tone, undoable: toast.undoable })),
    [{ id: "refresh", verb: "Checking for mail", tone: "busy", undoable: false }],
  );
  dismissActionToast("refresh");
  assert.deepEqual(getActionToasts(), []);
});

test("dismiss removes one toast and a fresh push replaces the same id", () => {
  resetActionToasts();
  pushActionToast({ id: "a", verb: "Archived" }, 0);
  pushActionToast({ id: "b", verb: "Trashed", count: 2 }, 0);
  dismissActionToast("a");
  assert.deepEqual(getActionToasts().map((toast) => toast.id), ["b"]);
  pushActionToast({ id: "b", verb: "Trashed", count: 2 }, 0);
  assert.deepEqual(getActionToasts().map((toast) => toast.id), ["b"]);
});

test("a step change updates the toast and announces; a count tick stays quiet", async () => {
  resetActionToasts();
  pushActionToast({ id: "refresh", verb: "Syncing labels…", undoable: false, tone: "busy" }, 0);
  await new Promise((resolve) => queueMicrotask(resolve));
  updateActionToast("refresh", "Loading inbox 1 of 50…");
  assert.equal(getActionToasts().at(-1)?.verb, "Loading inbox 1 of 50…");
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(getToastAnnouncement(), "Loading inbox 1 of 50….");
  updateActionToast("refresh", "Loading inbox 2 of 50…");
  assert.equal(getActionToasts().at(-1)?.verb, "Loading inbox 2 of 50…");
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(getToastAnnouncement(), "Loading inbox 1 of 50….");
});

test("action confirmation toasts last a second and a half", () => {
  assert.equal(TOAST_MS, 1_500);
  resetActionToasts();
  pushActionToast({ id: "archived", verb: "Archived" }, 0);
  pushActionToast({ id: "trashed", verb: "Trashed" }, 0);
  assert.equal(sweepActionToasts(TOAST_MS - 1), false);
  assert.equal(getActionToasts().length, 2);
  assert.equal(sweepActionToasts(TOAST_MS), true);
  assert.deepEqual(getActionToasts(), []);
});

test("a custom ttl keeps undo-send on its own countdown", () => {
  resetActionToasts();
  pushActionToast({ id: "sent", verb: "Queued to send", ttlMs: 5_000, progress: "countdown", progressMs: 5_000 }, 0);
  assert.equal(getActionToasts()[0]?.progress, "countdown");
  assert.equal(getActionToasts()[0]?.progressMs, 5_000);
  assert.equal(sweepActionToasts(TOAST_MS + 1), false);
  assert.deepEqual(getActionToasts().map((toast) => toast.id), ["sent"]);
  assert.equal(sweepActionToasts(5_000), true);
  assert.deepEqual(getActionToasts(), []);
});

test("dismissing the last toast drops a stuck hover pause", () => {
  resetActionToasts();
  pushActionToast({ id: "a", verb: "Archived" }, 0);
  pauseActionToasts(100);
  dismissActionToast("a");
  pushActionToast({ id: "b", verb: "Trashed" }, 1_000);
  assert.equal(sweepActionToasts(1_000 + TOAST_MS), true);
  assert.deepEqual(getActionToasts(), []);
});

test("a push announces on the live region after the current turn", async () => {
  resetActionToasts();
  pushActionToast({ verb: "Pinned", count: 4 }, 0);
  assert.equal(getToastAnnouncement(), "");
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.equal(getToastAnnouncement(), "Pinned 4. Undo.");
  resetActionToasts();
});

test("patch flips a queued-send toast to sending without undo", () => {
  resetActionToasts();
  pushActionToast({ id: "send", verb: "Queued to send", ttlMs: 10_000, progress: "countdown", progressMs: 5_000 }, 0);
  patchActionToast("send", { verb: "Sending…", undoable: false, progress: "indeterminate", progressMs: undefined, ttlMs: 120_000 }, 5_000);
  const toast = getActionToasts()[0];
  assert.equal(toast?.verb, "Sending…");
  assert.equal(toast?.undoable, false);
  assert.equal(toast?.progress, "indeterminate");
  assert.equal(toast?.progressMs, undefined);
  assert.equal(sweepActionToasts(10_000), false, "sending toast outlives the undo window");
  assert.equal(sweepActionToasts(125_000), true);
});
