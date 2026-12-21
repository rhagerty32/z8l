import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  foldedInboxTabs,
  hiddenCategoryLabelIds,
  hiddenCategoryTabs,
  inboxHoldsConversation,
  inboxHoldsTab,
  inboxPrefixKey,
  noticeBadgeCount,
  parkedInboxTabs,
  skipsHiddenCategory,
} from "./hiddenNotice.ts";
import { sanitizeSidebarItems, setSidebarItem } from "./sidebarOrder.ts";

const hidden = { "view:updates": false, "view:social": false };

test("hiding a category tab is a saved sidebarItems override", () => {
  const tabs = hiddenCategoryTabs(hidden);
  assert.deepEqual(tabs, ["social", "updates"]);
  assert.deepEqual(hiddenCategoryLabelIds(tabs), ["CATEGORY_SOCIAL", "CATEGORY_UPDATES"]);
  assert.deepEqual(setSidebarItem({}, "view:promotions", false), { "view:promotions": false });
  assert.deepEqual(sanitizeSidebarItems({ "view:forums": false, "view:primary": false }), { "view:forums": false });
  assert.deepEqual(setSidebarItem({ "view:promotions": false }, "view:promotions", true), {});
});

test("folding is off by default: hidden categories stay out of Inbox", () => {
  const prefs = { sidebarItems: hidden, foldHiddenCategories: false };
  assert.deepEqual(foldedInboxTabs(prefs), []);
  assert.deepEqual(parkedInboxTabs(prefs), ["social", "updates"]);
  assert.equal(inboxHoldsTab("updates", foldedInboxTabs(prefs)), false);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "updates" }, foldedInboxTabs(prefs)), false);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "primary" }, foldedInboxTabs(prefs)), true);
  assert.equal(skipsHiddenCategory({ mailbox: "inbox", inboxTab: "updates" }, parkedInboxTabs(prefs)), true);
  assert.equal(skipsHiddenCategory({ mailbox: "inbox", inboxTab: "primary" }, parkedInboxTabs(prefs)), false);
  assert.equal(inboxPrefixKey(foldedInboxTabs(prefs)), "box:tab:primary");
  assert.deepEqual(hiddenCategoryLabelIds(parkedInboxTabs(prefs)), ["CATEGORY_SOCIAL", "CATEGORY_UPDATES"]);
});

test("folding on: hidden category mail lands in Inbox, and archived mail does not", () => {
  const prefs = { sidebarItems: hidden, foldHiddenCategories: true };
  const tabs = foldedInboxTabs(prefs);
  assert.deepEqual(tabs, ["social", "updates"]);
  assert.deepEqual(parkedInboxTabs(prefs), []);
  assert.equal(inboxHoldsTab("primary", tabs), true);
  assert.equal(inboxHoldsTab("updates", tabs), true);
  assert.equal(inboxHoldsTab("promotions", tabs), false);
  assert.equal(inboxHoldsTab(null, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "updates" }, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "primary" }, tabs), true);
  assert.equal(inboxHoldsConversation({ mailbox: "inbox", inboxTab: "promotions" }, tabs), false);
  assert.equal(inboxHoldsConversation({ mailbox: "archive", inboxTab: "updates" }, tabs), false);
  assert.equal(skipsHiddenCategory({ mailbox: "inbox", inboxTab: "updates" }, parkedInboxTabs(prefs)), false);
  assert.equal(inboxPrefixKey(tabs), "box:inbox");
  assert.equal(inboxPrefixKey([]), "box:tab:primary");
});

test("the notice badge subtracts parked unread and keeps folded unread", () => {
  assert.equal(noticeBadgeCount(30, 5), 25);
  assert.equal(noticeBadgeCount(28, 0), 28);
  assert.equal(noticeBadgeCount(30, 0), 30);
  assert.equal(noticeBadgeCount(0, 4), 0);
});

test("the fold setting defaults off and persists", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const prefs = readFileSync(join(here, "appPrefs.ts"), "utf8");
  const settings = readFileSync(join(here, "components/SettingsSidebarPages.tsx"), "utf8");
  assert.match(prefs, /foldHiddenCategories: "z8l\.foldHiddenCategories"/);
  assert.match(prefs, /foldHiddenCategories: false/);
  assert.match(prefs, /persistBool\(PREF_KEYS\.foldHiddenCategories, next\.foldHiddenCategories\)/);
  assert.match(prefs, /foldHiddenCategories: readBool\(PREF_KEYS\.foldHiddenCategories/);
  assert.match(settings, /on=\{prefs\.foldHiddenCategories\}/);
  assert.match(settings, /patchAppPrefs\(\{ foldHiddenCategories: on \}\)/);
  assert.match(settings, /kicker="Fold hidden categories into Inbox"/);
});
