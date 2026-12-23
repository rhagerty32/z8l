import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFilterRule,
  describeFilter,
  isBlockFilter,
  isSenderCategoryFilter,
  isSenderRouteFilter,
  senderRouteFilterAction,
} from "./filterRules.js";

test("buildFilterRule validates criteria and actions", () => {
  assert.ok("error" in buildFilterRule({ skipInbox: true }));
  assert.ok("error" in buildFilterRule({ from: "a@b.co" }));
  const rule = buildFilterRule({ from: "news@x.co", skipInbox: true, markRead: true, labelId: "Label_1" });
  assert.deepEqual(rule, {
    criteria: { from: "news@x.co" },
    action: { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX", "UNREAD"] },
  });
  const trash = buildFilterRule({ query: "lottery", trash: true });
  assert.deepEqual(trash, {
    criteria: { query: "lottery" },
    action: { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] },
  });
});

test("buildFilterRule applies a category action", () => {
  const rule = buildFilterRule({ from: "news@x.co", category: "promotions" });
  assert.deepEqual(rule, {
    criteria: { from: "news@x.co" },
    action: {
      addLabelIds: ["CATEGORY_PROMOTIONS"],
      removeLabelIds: ["CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"],
    },
  });
  assert.ok("error" in buildFilterRule({ from: "news@x.co", category: "inbox" as never }));
});

test("describeFilter and isBlockFilter read Gmail's shape", () => {
  const block = {
    id: "1",
    criteria: { from: "spam@x.co" },
    action: { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] },
  };
  assert.equal(isBlockFilter(block), true);
  assert.equal(describeFilter(block), "from spam@x.co → delete");
  assert.equal(
    describeFilter(
      { criteria: { query: "category:promotions" }, action: { removeLabelIds: ["UNREAD"] } },
    ),
    "category:promotions → mark read",
  );
  assert.equal(
    describeFilter({
      criteria: { from: "news@x.co" },
      action: {
        addLabelIds: ["CATEGORY_SOCIAL"],
        removeLabelIds: ["CATEGORY_PERSONAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"],
      },
    }),
    "from news@x.co → category Social",
  );
  assert.equal(
    isSenderCategoryFilter(
      {
        criteria: { from: "News@x.co" },
        action: { addLabelIds: ["CATEGORY_UPDATES"], removeLabelIds: ["CATEGORY_PERSONAL"] },
      },
      "news@x.co",
    ),
    true,
  );
  assert.equal(
    isSenderCategoryFilter(
      { criteria: { from: "news@x.co" }, action: { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] } },
      "news@x.co",
    ),
    false,
  );
});

test("senderRouteFilterAction maps mailbox and category destinations", () => {
  assert.deepEqual(senderRouteFilterAction({ kind: "mailbox", mailbox: "archive" }), {
    removeLabelIds: ["INBOX"],
  });
  assert.deepEqual(senderRouteFilterAction({ kind: "mailbox", mailbox: "spam" }), {
    addLabelIds: ["SPAM"],
    removeLabelIds: ["INBOX"],
  });
  assert.deepEqual(senderRouteFilterAction({ kind: "category", tab: "updates" }), {
    addLabelIds: ["CATEGORY_UPDATES"],
    removeLabelIds: ["CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_FORUMS"],
  });
});

test("isSenderRouteFilter matches from-only mailbox and category routes", () => {
  assert.equal(
    isSenderRouteFilter(
      { criteria: { from: "news@x.co" }, action: { removeLabelIds: ["INBOX"] } },
      "news@x.co",
    ),
    true,
  );
  assert.equal(
    isSenderRouteFilter(
      { criteria: { from: "news@x.co", subject: "sale" }, action: { removeLabelIds: ["INBOX"] } },
      "news@x.co",
    ),
    false,
  );
  assert.equal(
    isSenderRouteFilter(
      { criteria: { from: "news@x.co" }, action: { addLabelIds: ["STARRED"], removeLabelIds: ["INBOX"] } },
      "news@x.co",
    ),
    false,
  );
});
