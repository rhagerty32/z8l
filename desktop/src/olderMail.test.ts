import assert from "node:assert/strict";
import test from "node:test";
import { loadOlderRequest } from "./olderMail.ts";
import type { Nav } from "./types.ts";

test("inbox-backed views page Gmail, and an open Gmail search pages too", () => {
  const inbox: Nav = { kind: "mailbox", mailbox: "inbox" };
  assert.deepEqual(loadOlderRequest(inbox, "", null), { kind: "mailbox", mailbox: "inbox" });
  assert.equal(loadOlderRequest(inbox, "invoice", null), null);
  assert.deepEqual(loadOlderRequest(inbox, "invoice", { query: "invoice", exhausted: false }), {
    kind: "search",
    query: "invoice",
  });
  assert.equal(loadOlderRequest(inbox, "invoice", { query: "invoice", exhausted: true }), null);
  assert.equal(loadOlderRequest(inbox, "invoice", { query: "other", exhausted: false }), null);
  assert.deepEqual(loadOlderRequest({ kind: "z8l", bucket: "feed" }, "", null), { kind: "z8l" });
  assert.deepEqual(loadOlderRequest({ kind: "tab", tab: "primary" }, "", null), { kind: "tab", tab: "primary" });
  assert.equal(loadOlderRequest({ kind: "waiting" }, "", null), null);
  assert.equal(loadOlderRequest({ kind: "snoozed" }, "", null), null);
  assert.equal(loadOlderRequest({ kind: "scheduled" }, "", null), null);
});
