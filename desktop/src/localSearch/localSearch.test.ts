import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation } from "../types.ts";
import type { Hit } from "./port.ts";
import { localFirstIds, mergeAfter } from "./remoteMerge.ts";
import { stableMerge, toLocalMail } from "./toPaletteMail.ts";

const hit = (conversationId: string, extra: Partial<Hit> = {}): Hit => ({
  conversationId,
  gmailThreadId: `g-${conversationId}`,
  score: 1,
  matchedBy: "exact",
  sentAt: 0,
  source: "email",
  ...extra,
});
const convo = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra }) as unknown as Conversation;

test("toLocalMail keeps rank order, collects uncached hits and applies pinned/snoozed post-filters", () => {
  const conversations = [convo("a"), convo("b", { pinnedAt: 5 }), convo("c")];
  const hits = [hit("c"), hit("x"), hit("b"), hit("a")];
  const all = toLocalMail(conversations, hits, undefined, () => false);
  assert.deepEqual(all.conversations.map((e) => e.conversation.id), ["c", "b", "a"]);
  assert.deepEqual(all.uncached, ["g-x"]);
  const pinned = toLocalMail(conversations, hits, { pinned: true }, () => false);
  assert.deepEqual(pinned.conversations.map((e) => e.conversation.id), ["b"]);
  assert.deepEqual(pinned.uncached, []);
  const snoozed = toLocalMail(conversations, hits, { snoozed: true }, (id) => id === "a");
  assert.deepEqual(snoozed.conversations.map((e) => e.conversation.id), ["a"]);
});

test("stableMerge keeps the row under the cursor where it was when final results replace exact", () => {
  const exact = [hit("a"), hit("b"), hit("c")];
  const final = [hit("d", { matchedBy: "semantic" }), hit("b", { matchedBy: "both" }), hit("a"), hit("e")];
  assert.deepEqual(stableMerge(exact, final, null).map((h) => h.conversationId), ["d", "b", "a", "e"]);
  const merged = stableMerge(exact, final, "b");
  assert.deepEqual(merged.map((h) => h.conversationId), ["a", "b", "d", "e"]);
  assert.equal(merged[1]!.matchedBy, "both");
});

test("mergeAfter puts local ids first and appends Gmail's without duplicates", () => {
  assert.deepEqual(mergeAfter(["a", "b"], ["b", "c", "a", "d"]), ["a", "b", "c", "d"]);
  assert.deepEqual(mergeAfter([], ["x"]), ["x"]);
});

test("localFirstIds is a no-op when the local index isn't connected (Gmail search unchanged)", async () => {
  assert.deepEqual(await localFirstIds("revenue share", () => [], () => false), []);
});
