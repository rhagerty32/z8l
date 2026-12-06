import assert from "node:assert/strict";
import test from "node:test";
import { readClearOnSelect, readClearsOnNav } from "./unreadAdvance.ts";

test("Unread keeps the thread you open and clears the one you leave", () => {
  assert.equal(readClearOnSelect({ inUnread: true, fromID: "healthcare", toID: "noreply" }), "healthcare");
  assert.equal(readClearOnSelect({ inUnread: true, fromID: null, toID: "noreply" }), null);
  assert.equal(readClearOnSelect({ inUnread: true, fromID: "noreply", toID: "noreply" }), null);
});

test("other lists still clear the thread you open", () => {
  assert.equal(readClearOnSelect({ inUnread: false, fromID: "healthcare", toID: "noreply" }), "noreply");
});

test("opening Unread does not clear the thread you land on", () => {
  assert.deepEqual(
    readClearsOnNav({ fromUnread: false, toUnread: true, fromID: "inbox-thread", toID: "healthcare" }),
    [],
  );
});

test("leaving Unread clears the thread you were reading", () => {
  assert.deepEqual(
    readClearsOnNav({ fromUnread: true, toUnread: false, fromID: "healthcare", toID: "other" }),
    ["other", "healthcare"],
  );
  assert.deepEqual(
    readClearsOnNav({ fromUnread: true, toUnread: false, fromID: "healthcare", toID: "healthcare" }),
    ["healthcare"],
  );
});
