import assert from "node:assert/strict";
import test from "node:test";
import {
  accountUnreadMove,
  accountUnreadShift,
  accountUnreadThreads,
  normalizeAccountUnread,
} from "./unreadAccount.js";

test("account unread is every unread thread except spam and trash", () => {
  assert.equal(accountUnreadThreads({ unread: 40, spam: 6, trash: 2 }), 32);
  assert.equal(accountUnreadThreads({ unread: 3, spam: 5, trash: 1 }), 0);
  assert.equal(accountUnreadThreads({ unread: Number.NaN, spam: 1, trash: 1 }), 0);
});

test("reading or trashing a counted thread moves the total by one", () => {
  assert.equal(accountUnreadShift("inbox", true, false), -1);
  assert.equal(accountUnreadShift("archive", false, true), 1);
  assert.equal(accountUnreadShift("inbox", false, false), 0);
  assert.equal(accountUnreadShift("spam", true, false), 0);
  assert.equal(accountUnreadMove("inbox", "trash", true), -1);
  assert.equal(accountUnreadMove("spam", "inbox", true), 1);
  assert.equal(accountUnreadMove("inbox", "archive", true), 0);
  assert.equal(accountUnreadMove("inbox", "trash", false), 0);
});

test("a stored unread total is a non-negative integer or unknown", () => {
  assert.equal(normalizeAccountUnread(12), 12);
  assert.equal(normalizeAccountUnread(0), 0);
  assert.equal(normalizeAccountUnread(-1), null);
  assert.equal(normalizeAccountUnread(1.5), null);
  assert.equal(normalizeAccountUnread("12"), null);
  assert.equal(normalizeAccountUnread(undefined), null);
});
