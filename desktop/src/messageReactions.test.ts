import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { dismissActionToast, getActionToasts } from "./actionToast.ts";
import {
  getPendingReactions,
  getSentReactionCache,
  reactToMessage,
  resetReactionsForTest,
  undoReaction,
} from "./messageReactions.ts";
import type { SendReactionPayload } from "./desktopApi.ts";

const payload = (emoji: string): SendReactionPayload => ({
  to: ["marco@example.com"],
  cc: [],
  subject: "Quote",
  emoji,
  threadId: "t1",
  inReplyTo: "m1@x",
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  for (const toast of getActionToasts()) dismissActionToast(toast.id);
});

test("a reaction shows at once and is sent after the undo window", async () => {
  const calls: SendReactionPayload[] = [];
  resetReactionsForTest({
    undoMs: 20,
    sender: async (p) => {
      calls.push(p);
      return { gmailMessageID: "g-1" };
    },
  });
  const key = reactToMessage({ messageID: "m1", emoji: "👍", payload: payload("👍") });
  assert.ok(key);
  assert.equal(getPendingReactions().length, 1, "chip is there before anything is sent");
  assert.equal(calls.length, 0);
  await wait(60);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.emoji, "👍");
  assert.equal(getPendingReactions().length, 0);
  assert.deepEqual(
    getSentReactionCache().map((row) => [row.messageID, row.emoji, row.gmailMessageID]),
    [["m1", "👍", "g-1"]],
  );
});

test("Undo in the undo window stops the send", async () => {
  let calls = 0;
  resetReactionsForTest({ undoMs: 30, sender: async () => (calls++, { gmailMessageID: "g" }) });
  const key = reactToMessage({ messageID: "m1", emoji: "🎉", payload: payload("🎉") })!;
  assert.equal(undoReaction(key), true);
  await wait(70);
  assert.equal(calls, 0);
  assert.equal(getPendingReactions().length, 0);
});

test("the same emoji is not queued twice on one message", () => {
  resetReactionsForTest({ undoMs: 1000 });
  assert.ok(reactToMessage({ messageID: "m1", emoji: "👍", payload: payload("👍") }));
  assert.equal(reactToMessage({ messageID: "m1", emoji: "👍", payload: payload("👍") }), null);
});

test("a failed send removes the chip and offers Retry, which sends again", async () => {
  let fail = true;
  let calls = 0;
  resetReactionsForTest({
    undoMs: 10,
    sender: async () => {
      calls++;
      if (fail) throw new Error("Network down.");
      return { gmailMessageID: "g-2" };
    },
  });
  reactToMessage({ messageID: "m1", emoji: "❤️", payload: payload("❤️") });
  await wait(50);
  assert.equal(getPendingReactions().length, 0, "rolled back");
  assert.equal(getSentReactionCache().length, 0);
  const toast = getActionToasts().at(-1);
  assert.equal(toast?.tone, "error");
  assert.match(toast?.verb ?? "", /Couldn't send ❤️ reaction\. Network down\./);
  assert.equal(toast?.action?.label, "Retry");
  fail = false;
  toast?.action?.run();
  await wait(50);
  assert.equal(calls, 2);
  assert.equal(getSentReactionCache().length, 1);
});
