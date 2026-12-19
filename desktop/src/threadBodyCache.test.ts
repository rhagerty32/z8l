import assert from "node:assert/strict";
import test from "node:test";
import { cachedThreadBody, messagesForOpenThread, rememberThreadBody, threadBodyReady } from "./threadBodyCache.ts";
import type { Message } from "./types";

function message(id: string, partial = false): Message {
  return {
    id,
    conversationID: "t",
    from: "a@b.co",
    sentAt: "",
    body: partial ? "snip" : "hello",
    recipientEmails: [],
    attachments: [],
    isPartial: partial,
  };
}

test("an unsent draft snippet still counts as a full thread", () => {
  const list = [message("1"), { ...message("2", true), isDraft: true }];
  assert.equal(threadBodyReady(list), true);
  rememberThreadBody("drafty", list);
  assert.equal(messagesForOpenThread(list, "drafty"), list);
});

test("a full body is reused and a snippet is not", () => {
  rememberThreadBody("a", [message("1")]);
  rememberThreadBody("b", [message("2", true)]);
  assert.equal(threadBodyReady(cachedThreadBody("a")), true);
  assert.equal(cachedThreadBody("b"), undefined);
  assert.equal(messagesForOpenThread(undefined, "a")?.[0]?.id, "1");
  assert.equal(messagesForOpenThread([message("3")], "missing")?.[0]?.id, "3");
});
