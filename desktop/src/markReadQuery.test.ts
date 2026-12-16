import assert from "node:assert/strict";
import test from "node:test";
import { markReadSweep } from "./markReadQuery.ts";

test("Mark all as read searches the row, and a hidden count is not required", () => {
  assert.deepEqual(markReadSweep({ kind: "tab", tab: "updates" }, null), {
    query: "is:unread category:updates",
    labelIds: ["CATEGORY_UPDATES"],
  });
  assert.deepEqual(markReadSweep({ kind: "mailbox", mailbox: "spam" }, null), {
    query: "is:unread in:spam",
    labelIds: ["SPAM"],
  });
  assert.deepEqual(markReadSweep({ kind: "todo" }, "Label_todo"), {
    query: "is:unread label:Label_todo",
    labelIds: ["Label_todo"],
  });
  assert.equal(markReadSweep({ kind: "waiting" }, null), null);
  assert.equal(markReadSweep({ kind: "todo" }, null), null);
  assert.equal(markReadSweep({ kind: "label", id: "not a label" }, null), null);
});
