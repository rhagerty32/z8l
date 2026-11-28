import assert from "node:assert/strict";
import test from "node:test";
import { writeFailureToast } from "./writeFailure.ts";
import { dismissActionToast, getActionToasts, pushActionToast, resetActionToasts, sweepActionToasts, ERROR_TOAST_MS, TOAST_MS } from "./actionToast.ts";

test("a write failure becomes an error toast with a Retry that re-runs the same op", () => {
  const calls: string[] = [];
  const toast = writeFailureToast({ op: "archive", conversationID: "c1", message: "Gmail API error (500)" }, (op, id) => calls.push(`${op}:${id}`));
  assert.equal(toast.verb, "Couldn’t archive");
  assert.equal(toast.tone, "error");
  assert.equal(toast.undoable, false);
  assert.equal(toast.action.label, "Retry");
  toast.action.run();
  assert.deepEqual(calls, ["archive:c1"]);
});

test("the same failure on the same thread replaces its toast instead of stacking", () => {
  resetActionToasts();
  const retry = () => undefined;
  pushActionToast(writeFailureToast({ op: "trash", conversationID: "c1", message: "x" }, retry), 0);
  pushActionToast(writeFailureToast({ op: "trash", conversationID: "c1", message: "x" }, retry), 0);
  pushActionToast(writeFailureToast({ op: "trash", conversationID: "c2", message: "x" }, retry), 0);
  assert.equal(getActionToasts().length, 2);
  const shown = getActionToasts()[0]!;
  assert.equal(shown.tone, "error");
  assert.equal(typeof shown.action?.run, "function");
  dismissActionToast(shown.id);
  assert.equal(getActionToasts().length, 1);
});

test("error toasts stay longer than action toasts", () => {
  resetActionToasts();
  pushActionToast({ id: "ok", verb: "Archived" }, 0);
  pushActionToast({ id: "bad", verb: "Couldn’t archive", undoable: false, tone: "error", action: { label: "Retry", run: () => undefined } }, 0);
  sweepActionToasts(TOAST_MS + 1);
  assert.deepEqual(getActionToasts().map((t) => t.id), ["bad"]);
  sweepActionToasts(ERROR_TOAST_MS + 1);
  assert.equal(getActionToasts().length, 0);
});
