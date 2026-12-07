import assert from "node:assert/strict";
import test from "node:test";
import { NotificationOpenQueue } from "./notificationOpen.ts";

const base = { search: "", remoteSearch: null, threadLayout: null };

test("an open waits until the thread is in this window's mailbox", () => {
  const queue = new NotificationOpenQueue();
  queue.request(" c2 ");
  assert.equal(queue.take({ ...base, conversationIDs: ["c1"] }), null);
  assert.equal(queue.pending(), "c2");
  assert.deepEqual(queue.take({ ...base, conversationIDs: ["c1", "c2"] }), {
    conversationID: "c2",
    clearSearch: false,
    dropLayout: false,
  });
  assert.equal(queue.pending(), null, "it opens once");
  assert.equal(queue.take({ ...base, conversationIDs: ["c1", "c2"] }), null);
});

test("a search that would hide the thread is cleared", () => {
  const queue = new NotificationOpenQueue();
  queue.request("c2");
  assert.equal(queue.take({ ...base, search: "invoice", conversationIDs: new Set(["c2"]) })?.clearSearch, true);
  queue.request("c2");
  assert.equal(
    queue.take({ ...base, remoteSearch: { query: "x" }, conversationIDs: new Set(["c2"]) })?.clearSearch,
    true,
  );
});

test("a split that does not hold the thread is closed; one that does is kept", () => {
  const queue = new NotificationOpenQueue();
  queue.request("c3");
  assert.equal(
    queue.take({ ...base, threadLayout: { kind: "row", ids: ["c1", "c2"] }, conversationIDs: ["c1", "c2", "c3"] })
      ?.dropLayout,
    true,
  );
  queue.request("c2");
  assert.equal(
    queue.take({ ...base, threadLayout: { kind: "row", ids: ["c1", "c2"] }, conversationIDs: ["c1", "c2", "c3"] })
      ?.dropLayout,
    false,
  );
});

test("blank ids are ignored", () => {
  const queue = new NotificationOpenQueue();
  queue.request("   ");
  assert.equal(queue.pending(), null);
});
