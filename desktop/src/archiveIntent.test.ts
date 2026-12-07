import assert from "node:assert/strict";
import test from "node:test";
import { ArchiveFlipGuard, FLIP_GUARD_MS, planArchive } from "./archiveIntent.ts";

test("an inbox selection archives", () => {
  assert.deepEqual(planArchive([{ id: "a", mailbox: "inbox" }, { id: "b", mailbox: "inbox" }]), { direction: "archive", ids: ["a", "b"] });
});

test("a mixed selection archives the rest instead of restoring the archived ones", () => {
  assert.deepEqual(
    planArchive([{ id: "a", mailbox: "archive" }, { id: "b", mailbox: "inbox" }, { id: "c", mailbox: "archive" }]),
    { direction: "archive", ids: ["b"] },
  );
});

test("an all-archived selection restores", () => {
  assert.deepEqual(planArchive([{ id: "a", mailbox: "archive" }, { id: "b", mailbox: "archive" }]), { direction: "restore", ids: ["a", "b"] });
});

test("Spam goes through the same action (Not spam) and Trash is left alone", () => {
  assert.deepEqual(planArchive([{ id: "a", mailbox: "spam" }, { id: "b", mailbox: "trash" }]), { direction: "archive", ids: ["a"] });
  assert.deepEqual(planArchive([{ id: "b", mailbox: "trash" }]), { direction: "none", ids: [] });
  assert.deepEqual(planArchive([]), { direction: "none", ids: [] });
});

test("a double tap cannot reverse itself, but a deliberate toggle later still works", () => {
  const guard = new ArchiveFlipGuard();
  assert.equal(guard.shouldSkip("a", "archive", 1000), false);
  guard.note("a", "archive", 1000);
  assert.equal(guard.shouldSkip("a", "restore", 1000 + 100), true);
  assert.equal(guard.shouldSkip("a", "archive", 1000 + 100), false, "same direction is not a flip");
  assert.equal(guard.shouldSkip("b", "restore", 1000 + 100), false, "other threads are unaffected");
  assert.equal(guard.shouldSkip("a", "restore", 1000 + FLIP_GUARD_MS), false);
});
