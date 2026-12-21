import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  },
});

const { listSavedSearches, saveSearch, removeSavedSearch } = await import("./savedSearches.ts");
const { setReplyReminder, takeDueReplyReminders, listReplyReminders } = await import(
  "./remindIfNoReply.ts"
);

test("saved searches dedupe by query and remove by id", () => {
  store.clear();
  saveSearch("Invoices", "from:billing has:attachment");
  saveSearch("Invoices v2", "from:billing has:attachment");
  const list = listSavedSearches();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.name, "Invoices v2");
  assert.equal(removeSavedSearch(list[0]!.id).length, 0);
});

test("remind-if-no-reply fires only when due and unanswered", () => {
  store.clear();
  setReplyReminder({ conversationID: "c1", at: 1000, knownMessageIDs: ["m1"] });
  setReplyReminder({ conversationID: "c2", at: 1000, knownMessageIDs: ["m2"] });
  setReplyReminder({ conversationID: "c3", at: 999_999, knownMessageIDs: [] });
  const inbound = new Map([
    ["c1", ["m1"]],
    ["c2", ["m2", "m-reply"]],
  ]);
  const due = takeDueReplyReminders(inbound, 2000);
  assert.deepEqual(due.map((r) => r.conversationID), ["c1"]);
  assert.deepEqual(listReplyReminders().map((r) => r.conversationID), ["c3"]);
});
