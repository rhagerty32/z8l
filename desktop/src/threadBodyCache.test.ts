import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import {
  cachedThreadBody,
  clearThreadBodies,
  ingestThreadBodies,
  messagesForOpenThread,
  peekThreadBody,
  protectThreadBodies,
  rememberThreadBody,
  THREAD_BODY_CACHE_MAX,
  THREAD_BODY_CACHE_MAX_CHARS,
  threadBodyCached,
  threadBodyReady,
} from "./threadBodyCache.ts";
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

beforeEach(() => {
  clearThreadBodies();
});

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

test("a prefetched body survives prune and opens without waiting on IPC", () => {
  ingestThreadBodies({ warm: [message("m1")], snip: [message("s", true)] });
  assert.equal(threadBodyCached("warm"), true);
  assert.equal(threadBodyCached("snip"), false);
  assert.equal(peekThreadBody("warm")?.[0]?.id, "m1");
  const opened = messagesForOpenThread(undefined, "warm");
  assert.equal(threadBodyReady(opened), true);
  assert.equal(opened?.[0]?.body, "hello");
});

test("a later snippet delta keeps the cached full body", () => {
  rememberThreadBody("t", [message("m")]);
  ingestThreadBodies({ t: [message("m", true)] });
  assert.equal(threadBodyCached("t"), true);
  assert.equal(messagesForOpenThread(undefined, "t")?.[0]?.body, "hello");
});

test("a newer message or a changed count invalidates the cached full body", () => {
  rememberThreadBody("t", [message("m")]);
  ingestThreadBodies({ t: [message("m2", true)] });
  assert.equal(threadBodyCached("t"), false);

  rememberThreadBody("t", [message("m")]);
  ingestThreadBodies({ t: [message("m"), message("m2", true)] });
  assert.equal(threadBodyCached("t"), false);

  rememberThreadBody("t", [{ ...message("m"), sentAt: "2026-01-01T00:00:00Z" }]);
  ingestThreadBodies({ t: [{ ...message("m", true), sentAt: "2026-01-02T00:00:00Z" }] });
  assert.equal(threadBodyCached("t"), false);
});

test("the LRU keeps the newest prefetched bodies within the memory bound", () => {
  assert.ok(THREAD_BODY_CACHE_MAX >= 48);
  const oldestFirst = Array.from({ length: THREAD_BODY_CACHE_MAX + 5 }, (_, i) => `t${i}`);
  const messages = Object.fromEntries(oldestFirst.map((id) => [id, [message(id)]]));
  ingestThreadBodies(messages, oldestFirst);
  assert.equal(threadBodyCached("t0"), false);
  assert.equal(threadBodyCached("t4"), false);
  assert.equal(threadBodyCached(`t${THREAD_BODY_CACHE_MAX + 4}`), true);
  assert.equal(threadBodyCached("t5"), true);
  assert.equal(peekThreadBody("t5")?.[0]?.id, "t5");
});

test("newest-inbox warming does not evict currently visible viewport threads", () => {
  const visible = ["view-a", "view-b", "view-c"];
  for (const id of visible) rememberThreadBody(id, [message(id)]);
  protectThreadBodies(visible);
  const newest = Array.from({ length: THREAD_BODY_CACHE_MAX }, (_, i) => `new-${i}`);
  ingestThreadBodies(
    Object.fromEntries(newest.map((id) => [id, [message(id)]])),
    newest,
  );
  assert.equal(threadBodyCached("view-a"), true);
  assert.equal(threadBodyCached("view-b"), true);
  assert.equal(threadBodyCached("view-c"), true);
  assert.equal(threadBodyCached("new-0"), false);
});

test("the chars bound evicts oldest huge threads well before the count bound", () => {
  const huge = "x".repeat(Math.floor(THREAD_BODY_CACHE_MAX_CHARS / 2) + 1);
  rememberThreadBody("huge-a", [{ ...message("a"), htmlBody: huge }]);
  rememberThreadBody("huge-b", [{ ...message("b"), htmlBody: huge }]);
  rememberThreadBody("small", [message("s")]);
  assert.equal(threadBodyCached("huge-a"), false);
  assert.equal(threadBodyCached("huge-b"), true);
  assert.equal(threadBodyCached("small"), true);
});

test("protected threads survive the chars bound; a lone huge thread is kept", () => {
  const huge = "x".repeat(THREAD_BODY_CACHE_MAX_CHARS + 1);
  rememberThreadBody("visible", [{ ...message("v"), htmlBody: huge }]);
  protectThreadBodies(["visible"]);
  rememberThreadBody("other", [message("o")]);
  assert.equal(threadBodyCached("visible"), true);
  clearThreadBodies();
  rememberThreadBody("lone", [{ ...message("l"), htmlBody: huge }]);
  assert.equal(threadBodyCached("lone"), true);
});
