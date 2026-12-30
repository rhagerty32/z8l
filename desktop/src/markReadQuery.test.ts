import assert from "node:assert/strict";
import test from "node:test";
import { markReadSweep, markReadSweeps } from "./markReadQuery.ts";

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
    query: 'is:unread label:"z8l/To do"',
    labelIds: ["Label_todo"],
  });
  assert.deepEqual(markReadSweep({ kind: "all" }, null), {
    query: "is:unread {in:inbox in:sent in:drafts} -in:spam -in:trash",
    labelIds: [],
  });
  assert.equal(markReadSweep({ kind: "waiting" }, null), null);
  assert.equal(markReadSweep({ kind: "todo" }, null), null);
  assert.equal(markReadSweep({ kind: "label", id: "not a label" }, null), null);
});

test("Inbox mark-all-as-read includes folded categories and not archived mail", () => {
  assert.deepEqual(markReadSweeps({ kind: "tab", tab: "primary" }, null, []), [
    { query: "is:unread in:inbox -category:social -category:promotions -category:updates -category:forums", labelIds: ["CATEGORY_PERSONAL"] },
  ]);
  assert.deepEqual(markReadSweeps({ kind: "tab", tab: "primary" }, null, ["updates"]), [
    { query: "is:unread in:inbox -category:social -category:promotions -category:updates -category:forums", labelIds: ["CATEGORY_PERSONAL"] },
    { query: "is:unread category:updates", labelIds: ["CATEGORY_UPDATES"] },
  ]);
  assert.deepEqual(
    markReadSweeps({ kind: "tab", tab: "primary" }, null, ["social", "promotions", "updates", "forums"]),
    [{ query: "is:unread in:inbox", labelIds: ["INBOX"] }],
  );
  assert.deepEqual(markReadSweeps({ kind: "tab", tab: "updates" }, null, ["updates"]), [
    { query: "is:unread category:updates", labelIds: ["CATEGORY_UPDATES"] },
  ]);
});


test("label sweeps search by display name, and refuse when the name is unknown", () => {
  assert.deepEqual(
    markReadSweep({ kind: "label", id: "Label_42" }, null, [{ id: "Label_42", name: "Clients/EPGS" }]),
    { query: "is:unread label:Clients/EPGS", labelIds: ["Label_42"] },
  );
  assert.deepEqual(
    markReadSweep({ kind: "label", id: "Label_42" }, null, [{ id: "Label_42", name: "My Label" }]),
    { query: 'is:unread label:"My Label"', labelIds: ["Label_42"] },
  );
  assert.equal(markReadSweep({ kind: "label", id: "Label_42" }, null), null);
});
