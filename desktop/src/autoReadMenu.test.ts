import assert from "node:assert/strict";
import test from "node:test";
import { autoReadMenu, autoReadOn, optimisticAutoRead } from "./autoReadMenu.ts";

const empty = { categories: [], labelIds: [] };

test("Inbox and Unread offer the category list, and a stream toggles itself", () => {
  assert.equal(autoReadMenu({ kind: "z8l", bucket: "imbox" })?.kind, "categories");
  assert.equal(autoReadMenu({ kind: "unread" })?.kind, "categories");
  assert.deepEqual(autoReadMenu({ kind: "tab", tab: "promotions" }), {
    kind: "toggle",
    target: { kind: "category", category: "promotions" },
    toast: "Promotions",
  });
  assert.equal(autoReadMenu({ kind: "z8l", bucket: "feed" })?.kind, "toggle");
  assert.equal(autoReadMenu({ kind: "z8l", bucket: "paperTrail" })?.kind, "toggle");
  assert.deepEqual(autoReadMenu({ kind: "label", id: "Label_1" }, "Dev"), {
    kind: "toggle",
    target: { kind: "label", id: "Label_1" },
    toast: "Dev",
  });
  assert.equal(autoReadMenu({ kind: "tab", tab: "primary" }), null);
  assert.equal(autoReadMenu({ kind: "all" }), null);
  assert.equal(autoReadMenu({ kind: "mailbox", mailbox: "archive" }), null);
  assert.equal(autoReadMenu({ kind: "mailbox", mailbox: "drafts" }), null);
  assert.equal(autoReadMenu({ kind: "snoozed" }), null);
  assert.equal(autoReadMenu({ kind: "waiting" }), null);
});

test("Feed is on only when promotions, social, and forums are all on", () => {
  const partial = { categories: ["promotions", "social"], labelIds: [] };
  assert.equal(autoReadOn(partial, { kind: "feed" }), false);
  assert.equal(autoReadOn(partial, { kind: "category", category: "promotions" }), true);
  const all = optimisticAutoRead(partial, { kind: "feed" }, true);
  assert.equal(autoReadOn(all, { kind: "feed" }), true);
  assert.deepEqual(optimisticAutoRead(all, { kind: "feed" }, false).categories, []);
  assert.deepEqual(optimisticAutoRead(all, { kind: "paperTrail" }, true).categories.sort(), [
    "forums",
    "promotions",
    "social",
    "updates",
  ]);
  assert.deepEqual(optimisticAutoRead(empty, { kind: "label", id: "Label_9" }, true).labelIds, ["Label_9"]);
});
