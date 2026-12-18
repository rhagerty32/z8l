import assert from "node:assert/strict";
import test from "node:test";
import {
  hiddenCategoryLabelIds,
  hiddenCategoryTabs,
  noticeBadgeCount,
  skipsHiddenCategory,
} from "./hiddenNotice.ts";

test("a hidden Updates row is a category the notice path skips", () => {
  const tabs = hiddenCategoryTabs({ "view:updates": false, "view:social": false });
  assert.deepEqual(tabs, ["social", "updates"]);
  assert.deepEqual(hiddenCategoryLabelIds(tabs), ["CATEGORY_SOCIAL", "CATEGORY_UPDATES"]);
  assert.equal(skipsHiddenCategory({ mailbox: "inbox", inboxTab: "updates" }, tabs), true);
  assert.equal(skipsHiddenCategory({ mailbox: "inbox", inboxTab: "primary" }, tabs), false);
  assert.equal(skipsHiddenCategory({ mailbox: "archive", inboxTab: "updates" }, tabs), false);
});

test("the notice badge drops hidden category unread and clears at zero", () => {
  assert.equal(noticeBadgeCount(28, 28), 0);
  assert.equal(noticeBadgeCount(30, 28), 2);
  assert.equal(noticeBadgeCount(0, 4), 0);
});
