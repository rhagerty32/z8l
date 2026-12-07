import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { dismissActionToast, getActionToasts } from "./actionToast.ts";
import {
  REACTIONS_KEY,
  getMessageReactions,
  parseReactions,
  resetMessageReactionsForTest,
  subscribeMessageReactions,
  toggleMessageReaction,
  toggleReactionIn,
  toggleReactionList,
  type ReactionMap,
} from "./messageReactions.ts";

afterEach(() => {
  for (const toast of getActionToasts()) dismissActionToast(toast.id);
});

test("toggle adds at the end and takes it off on a second click", () => {
  assert.deepEqual(toggleReactionList([], "👍"), ["👍"]);
  assert.deepEqual(toggleReactionList(["👍"], "🔥"), ["👍", "🔥"]);
  assert.deepEqual(toggleReactionList(["👍", "🔥"], "👍"), ["🔥"]);
});

test("a message with no reactions left is dropped from the map", () => {
  const map = toggleReactionIn({ a: ["👍"] }, "a", "👍");
  assert.deepEqual(map, {});
});

test("the map keeps the newest messages under the cap", () => {
  let map: ReactionMap = {};
  for (const id of ["a", "b", "c", "d"]) map = toggleReactionIn(map, id, "👍", 3);
  assert.deepEqual(Object.keys(map), ["b", "c", "d"]);
  map = toggleReactionIn(map, "b", "🔥", 3);
  assert.deepEqual(Object.keys(map), ["c", "d", "b"]);
});

test("stored data is cleaned on read", () => {
  assert.deepEqual(parseReactions(null), {});
  assert.deepEqual(parseReactions("not json"), {});
  assert.deepEqual(parseReactions("[1,2]"), {});
  assert.deepEqual(parseReactions(JSON.stringify({ a: ["👍", "👍", 3, ""], b: "x", c: [] })), { a: ["👍"] });
});

test("picking a reaction shows it at once and saves it", async () => {
  const saved: ReactionMap[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  resetMessageReactionsForTest({
    persist: async (map) => {
      await gate;
      saved.push(map);
    },
  });
  let pings = 0;
  subscribeMessageReactions(() => pings++);
  const done = toggleMessageReaction("m1", "👍");
  assert.deepEqual(getMessageReactions("m1"), ["👍"], "chip shows before the save finishes");
  assert.equal(pings, 1);
  release();
  assert.equal(await done, true);
  assert.deepEqual(saved, [{ m1: ["👍"] }]);
});

test("clicking an existing reaction toggles it off", async () => {
  const saved: ReactionMap[] = [];
  resetMessageReactionsForTest({ persist: (map) => void saved.push(map), initial: { m1: ["👍", "🔥"] } });
  assert.equal(await toggleMessageReaction("m1", "👍"), true);
  assert.deepEqual(getMessageReactions("m1"), ["🔥"]);
  assert.equal(await toggleMessageReaction("m1", "🔥"), true);
  assert.deepEqual(getMessageReactions("m1"), []);
  assert.deepEqual(saved.at(-1), {});
});

test("a failed save rolls the chip back and offers Retry", async () => {
  let fail = true;
  resetMessageReactionsForTest({
    persist: () => {
      if (fail) throw new Error("quota");
    },
  });
  assert.equal(await toggleMessageReaction("m1", "❤️"), false);
  assert.deepEqual(getMessageReactions("m1"), []);
  const toast = getActionToasts().at(-1);
  assert.ok(toast);
  assert.equal(toast.tone, "error");
  assert.match(toast.verb, /Couldn't add ❤️/);
  assert.equal(toast.action?.label, "Retry");
  fail = false;
  toast.action?.run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(getMessageReactions("m1"), ["❤️"]);
});

test("a failed removal puts the reaction back", async () => {
  resetMessageReactionsForTest({
    persist: () => Promise.reject(new Error("blocked")),
    initial: { m1: ["👍"] },
  });
  assert.equal(await toggleMessageReaction("m1", "👍"), false);
  assert.deepEqual(getMessageReactions("m1"), ["👍"]);
  assert.match(getActionToasts().at(-1)?.verb ?? "", /Couldn't remove 👍/);
});

test("the default save writes localStorage under the reactions key", async () => {
  const store = new Map<string, string>();
  const g = globalThis as { localStorage?: unknown };
  const before = g.localStorage;
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  try {
    resetMessageReactionsForTest();
    assert.equal(await toggleMessageReaction("m9", "🎉"), true);
    assert.deepEqual(JSON.parse(store.get(REACTIONS_KEY) ?? "{}"), { m9: ["🎉"] });
  } finally {
    g.localStorage = before;
  }
});

test("empty ids and emoji are ignored", async () => {
  resetMessageReactionsForTest({ persist: () => assert.fail("should not save") });
  assert.equal(await toggleMessageReaction("", "👍"), false);
  assert.equal(await toggleMessageReaction("m1", ""), false);
});
