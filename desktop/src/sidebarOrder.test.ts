import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SIDEBAR_MAILBOXES,
  mergeSidebarOrder,
  moveSidebarItem,
  orderSidebarItems,
  sanitizeSidebarMailboxOrder,
  sidebarDropEdge,
  sidebarDropIndex,
} from "./sidebarOrder.ts";

test("saved mailbox order wins and unknown ids are dropped", () => {
  const items = ["view:imbox", "box:drafts", "box:archive", "box:snoozed"];
  assert.deepEqual(
    orderSidebarItems(items, ["box:snoozed", "nope", "box:drafts"], (id) => id),
    ["box:snoozed", "box:drafts", "view:imbox", "box:archive"],
  );
});

test("an empty save keeps the built-in order", () => {
  assert.deepEqual(orderSidebarItems(["a", "b"], [], (id) => id), ["a", "b"]);
});

test("moving a row uses the slot in the list that still contains it", () => {
  const ids = ["inbox", "drafts", "archive", "spam"];
  assert.deepEqual(moveSidebarItem(ids, "spam", 1), ["inbox", "spam", "drafts", "archive"]);
  assert.deepEqual(moveSidebarItem(ids, "inbox", 4), ["drafts", "archive", "spam", "inbox"]);
  assert.deepEqual(moveSidebarItem(ids, "drafts", 1), ids);
  assert.deepEqual(moveSidebarItem(ids, "drafts", 2), ids);
});

test("a hidden mailbox stays beside its old neighbor", () => {
  const visible = ["view:imbox", "box:trash", "box:drafts", "box:archive", "box:spam", "box:snoozed", "box:scheduled"];
  assert.deepEqual(mergeSidebarOrder([], DEFAULT_SIDEBAR_MAILBOXES, visible), [
    "view:imbox",
    "box:sent",
    "box:trash",
    "box:drafts",
    "box:archive",
    "box:spam",
    "box:snoozed",
    "box:scheduled",
  ]);
});

test("mailbox order rejects anything that is not a sidebar mailbox", () => {
  assert.deepEqual(sanitizeSidebarMailboxOrder(["box:drafts", "label:dev", "box:drafts", 3, "box:trash"]), [
    "box:drafts",
    "box:trash",
  ]);
});

test("the drop slot is the row whose midpoint the pointer has not passed", () => {
  const rows = [
    { top: 0, height: 24 },
    { top: 24, height: 24 },
    { top: 48, height: 24 },
  ];
  assert.equal(sidebarDropIndex(rows, 10), 0);
  assert.equal(sidebarDropIndex(rows, 20), 1);
  assert.equal(sidebarDropIndex(rows, 80), 3);
  assert.equal(sidebarDropEdge(0, 3, 0), "before");
  assert.equal(sidebarDropEdge(1, 3, 0), null);
  assert.equal(sidebarDropEdge(2, 3, 3), "after");
});
