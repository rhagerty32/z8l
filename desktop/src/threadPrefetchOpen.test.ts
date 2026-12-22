import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { threadPaneMode, threadTextReady } from "./threadWarm.ts";
import { clearThreadBodies, ingestThreadBodies, messagesForOpenThread, threadBodyReady } from "./threadBodyCache.ts";
import type { Message } from "./types";

function message(id: string, partial = false): Message {
  return {
    id,
    conversationID: "t",
    from: "a@b.co",
    sentAt: "",
    body: partial ? "snip" : "full body",
    recipientEmails: [],
    attachments: [],
    isPartial: partial,
  };
}

beforeEach(() => {
  clearThreadBodies();
});

test("opening a prefetched thread paints the full body with no skeleton", () => {
  ingestThreadBodies({ warm: [message("m1")] });
  const opened = messagesForOpenThread([message("snip", true)], "warm");
  assert.equal(threadBodyReady(opened), true);
  assert.equal(threadTextReady(opened, { gmailThreadID: "g1" }), true);
  assert.equal(threadPaneMode(threadTextReady(opened, { gmailThreadID: "g1" }), false), "thread");
});
