import assert from "node:assert/strict";
import test from "node:test";
import {
  hiddenCategoryLabelIds,
  hiddenCategoryTabs,
  inboxHoldsConversation,
  inboxHoldsTab,
  inboxPrefixKey,
  noticeBadgeCount,
} from "./hiddenNotice.ts";
import { sanitizeSidebarItems, setSidebarItem } from "./sidebarOrder.ts";

test("hiding a category tab is a saved sidebarItems override", () => {
  const tabs = hiddenCategoryTabs({ "view:updates": false, "view:social": false });
  assert.deepEqual(tabs, ["social", "updates"]);
  assert.deepEqual(hiddenCategoryLabelIds(tabs), ["CATEGORY_SOCIAL", "CATEGORY_UPDATES"]);
  assert.deepEqual(setSidebarItem({}, "view:promotions", false), { "view:promotions": false });
  assert.deepEqual(sanitizeSidebarItems({ "view:forums": false, "view:primary": false }), { "view:forums": false });
  assert.deepEqual(setSidebarItem({ "view:promotions": false }, "view:promotions", true), {});
});

test("hidden category mail lands in Inbox, and archived mail does not", () => {
  const tabs = hiddenCategoryTabs({ "view:updates": false, "view:social": false });
  assert.equal(inboxHoldsTab("primary", tabs), true);
  assert.equal(inboxHoldsTab("updates", tabs), true);
  assert.equal(inboxHoldsTab("promotions", tabs), false);
  assert.equal(inboxHoldsTab(null, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "updates" }, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "primary" }, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "promotions" }, tabs), false);
  assert.equal(inboxHoldsConversation({ mailbox: "archive", inboxTab: "updates" }, tabs), false);
  assert.equal(inboxPrefixKey(tabs), "box:inbox");
  assert.equal(inboxPrefixKey([]), "box:tab:primary");
});

test("the notice badge keeps folded category unread", () => {
  assert.equal(noticeBadgeCount(28, 0), 28);
  assert.equal(noticeBadgeCount(30, 0), 30);
  assert.equal(noticeBadgeCount(0, 4), 0);
});
