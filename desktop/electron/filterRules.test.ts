import assert from "node:assert/strict";
import test from "node:test";
import { buildFilterRule, describeFilter, isBlockFilter } from "./filterRules.js";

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
});
