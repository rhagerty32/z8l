import assert from "node:assert/strict";
import test from "node:test";
import { defaultInboxNav, sameNav, toggleFilterNav } from "./inboxNav.ts";

test("clicking Unread or Waiting again returns to the inbox", () => {
  const inbox = defaultInboxNav("z8l");
  assert.deepEqual(toggleFilterNav(inbox, { kind: "unread" }, "z8l"), { kind: "unread" });
  assert.deepEqual(toggleFilterNav({ kind: "unread" }, { kind: "unread" }, "z8l"), inbox);
  assert.deepEqual(toggleFilterNav({ kind: "waiting" }, { kind: "waiting" }, "z8l"), inbox);
  assert.deepEqual(toggleFilterNav({ kind: "unread" }, { kind: "waiting" }, "z8l"), { kind: "waiting" });
});

test("Gmail tabs fall back to Primary", () => {
  const primary = defaultInboxNav("gmail");
  assert.deepEqual(primary, { kind: "tab", tab: "primary" });
  assert.deepEqual(toggleFilterNav({ kind: "unread" }, { kind: "unread" }, "gmail"), primary);
  assert.equal(sameNav({ kind: "tab", tab: "primary" }, { kind: "tab", tab: "social" }), false);
  assert.equal(sameNav({ kind: "z8l", bucket: "imbox" }, { kind: "z8l", bucket: "imbox" }), true);
});
