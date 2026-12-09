import assert from "node:assert/strict";
import test from "node:test";
import {
  autoReadChanges,
  autoReadStatus,
  isMarkReadFilter,
  labelQuery,
  resolveAutoReadTarget,
  type SettingsFilter,
} from "./autoReadFilter.js";

const labels = [
  { id: "Label_1", name: "Dev" },
  { id: "Label_2", name: "Sales leads" },
];

function markRead(id: string, query: string, extra?: Partial<SettingsFilter>): SettingsFilter {
  return {
    id,
    criteria: { query },
    action: { removeLabelIds: ["UNREAD"] },
    ...extra,
  };
}

test("targets become the Gmail search a filter can run on new mail", () => {
  assert.deepEqual(resolveAutoReadTarget({ kind: "category", category: "promotions" }, labels), {
    queries: ["category:promotions"],
  });
  assert.deepEqual(resolveAutoReadTarget({ kind: "feed" }, labels), {
    queries: ["category:promotions", "category:social", "category:forums"],
  });
  assert.deepEqual(resolveAutoReadTarget({ kind: "paperTrail" }, labels), {
    queries: ["category:updates"],
  });
  assert.deepEqual(resolveAutoReadTarget({ kind: "label", id: "Label_1" }, labels), {
    queries: ["label:Dev"],
  });
  assert.equal(labelQuery("Sales leads"), 'label:"Sales leads"');
  assert.deepEqual(resolveAutoReadTarget({ kind: "label", id: "Label_2" }, labels)?.queries, ['label:"Sales leads"']);
});

test("rejects targets that would mark the whole mailbox or an unknown label", () => {
  assert.equal(resolveAutoReadTarget({ kind: "category", category: "inbox" }, labels), null);
  assert.equal(resolveAutoReadTarget({ kind: "label", id: "Label_missing" }, labels), null);
  assert.equal(resolveAutoReadTarget({ kind: "label", id: "../UNREAD" }, labels), null);
  assert.equal(resolveAutoReadTarget({ kind: "imbox" }, labels), null);
  assert.equal(labelQuery("   "), null);
});

test("only a filter whose sole action is removing UNREAD counts as ours", () => {
  assert.equal(isMarkReadFilter(markRead("a", "category:social")), true);
  assert.equal(
    isMarkReadFilter(markRead("b", "category:social", { action: { removeLabelIds: ["UNREAD", "INBOX"] } })),
    false,
  );
  assert.equal(
    isMarkReadFilter(markRead("c", "category:social", { action: { removeLabelIds: ["UNREAD"], addLabelIds: ["Label_1"] } })),
    false,
  );
  assert.equal(
    isMarkReadFilter({ id: "d", criteria: { query: "category:social", from: "news@x.com" }, action: { removeLabelIds: ["UNREAD"] } }),
    false,
  );
});

test("status and edits stay on our filters", () => {
  const filters = [
    markRead("p", "category:promotions"),
    markRead("s", " category:Social "),
    markRead("other", "category:promotions", { action: { removeLabelIds: ["INBOX"] } }),
    markRead("dev", "label:Dev"),
    markRead("sales", 'label:"Sales leads"'),
  ];
  assert.deepEqual(autoReadStatus(filters, labels), {
    categories: ["promotions", "social"],
    labelIds: ["Label_1", "Label_2"],
  });
  assert.deepEqual(autoReadChanges(filters, ["category:promotions", "category:forums"], true), {
    create: ["category:forums"],
    deleteIds: [],
  });
  assert.deepEqual(autoReadChanges(filters, ["category:promotions", "category:social"], false), {
    create: [],
    deleteIds: ["p", "s"],
  });
});
