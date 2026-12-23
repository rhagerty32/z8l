import assert from "node:assert/strict";
import test from "node:test";
import type { InboxTab } from "./types.js";
import {
  ALL_CATEGORY_LABEL_IDS,
  CATEGORY_LABELS,
  categoryFilterAction,
  categoryLabelId,
  categoryModifyDelta,
  inboxTabFromCategoryLabel,
  isInboxTab,
} from "./categoryLabels.js";

const TABS: InboxTab[] = ["primary", "social", "promotions", "updates", "forums"];

const EXPECTED: Record<InboxTab, string> = {
  primary: "CATEGORY_PERSONAL",
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

test("each InboxTab maps to its Gmail CATEGORY_* label", () => {
  for (const tab of TABS) {
    assert.equal(CATEGORY_LABELS[tab], EXPECTED[tab]);
    assert.equal(categoryLabelId(tab), EXPECTED[tab]);
    assert.equal(inboxTabFromCategoryLabel(EXPECTED[tab]), tab);
  }
  assert.deepEqual([...ALL_CATEGORY_LABEL_IDS], TABS.map((tab) => EXPECTED[tab]));
});

test("inboxTabFromCategoryLabel returns null for unknown ids", () => {
  assert.equal(inboxTabFromCategoryLabel("INBOX"), null);
  assert.equal(inboxTabFromCategoryLabel("CATEGORY_PERSONAL_EXTRA"), null);
  assert.equal(inboxTabFromCategoryLabel(""), null);
});

test("categoryModifyDelta for promotions adds CATEGORY_PROMOTIONS and removes the other four", () => {
  const delta = categoryModifyDelta("promotions");
  assert.deepEqual(delta.add, ["CATEGORY_PROMOTIONS"]);
  assert.deepEqual(
    [...delta.remove].sort(),
    ["CATEGORY_FORUMS", "CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_UPDATES"].sort(),
  );
  assert.equal(delta.add.includes("INBOX"), false);
  assert.equal(delta.remove.includes("INBOX"), false);
});

test("categoryModifyDelta for each tab adds that category and removes the other four", () => {
  for (const tab of TABS) {
    const target = EXPECTED[tab];
    const others = TABS.filter((other) => other !== tab).map((other) => EXPECTED[other]);
    const delta = categoryModifyDelta(tab);
    assert.deepEqual(delta.add, [target]);
    assert.deepEqual([...delta.remove].sort(), [...others].sort());
    assert.equal(delta.add.includes("INBOX"), false);
    assert.equal(delta.remove.includes("INBOX"), false);
  }
});

test("categoryFilterAction mirrors the modify delta as addLabelIds and removeLabelIds", () => {
  for (const tab of TABS) {
    const delta = categoryModifyDelta(tab);
    const action = categoryFilterAction(tab);
    assert.deepEqual(action.addLabelIds, delta.add);
    assert.deepEqual([...action.removeLabelIds].sort(), [...delta.remove].sort());
  }
});

test("isInboxTab accepts the five tabs and rejects junk", () => {
  for (const tab of TABS) {
    assert.equal(isInboxTab(tab), true);
  }
  assert.equal(isInboxTab("inbox"), false);
  assert.equal(isInboxTab("CATEGORY_PERSONAL"), false);
  assert.equal(isInboxTab("Primary"), false);
  assert.equal(isInboxTab(""), false);
  assert.equal(isInboxTab(null), false);
  assert.equal(isInboxTab(undefined), false);
  assert.equal(isInboxTab(1), false);
  assert.equal(isInboxTab({ tab: "primary" }), false);
});
