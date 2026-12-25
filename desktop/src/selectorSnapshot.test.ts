import assert from "node:assert/strict";
import test from "node:test";
import { createSelectorReader, holdShellPickEqual, shallowEqual } from "./selectorSnapshot.ts";

type S = { selectedID: string | null; search: string; messages: Record<string, number[]>; people: Record<string, string> };

function makeStore() {
  let state: S = { selectedID: "a", search: "", messages: {}, people: { x: "X" } };
  return {
    get: () => state,
    set(patch: Partial<S>) {
      state = { ...state, ...patch };
    },
  };
}

test("shallowEqual", () => {
  const a = {};
  assert.equal(shallowEqual({ a, b: 1 }, { a, b: 1 }), true);
  assert.equal(shallowEqual({ a, b: 1 }, { a: {}, b: 1 }), false);
  assert.equal(shallowEqual({ a }, { a, b: 1 } as never), false);
  assert.equal(shallowEqual(null, null), true);
  assert.equal(shallowEqual(1, 2), false);
});

test("a slice reader returns the same object while its fields are unchanged", () => {
  const store = makeStore();
  const pick = (s: S) => ({ people: s.people, messages: s.messages });
  const reader = createSelectorReader(store.get, () => pick, () => shallowEqual);
  const first = reader.read();
  store.set({ search: "hello" }); // typing in search: not in the slice
  store.set({ selectedID: "b" }); // j/k: not in the slice
  assert.equal(reader.read(), first, "same snapshot, so the component does not re-render");
  assert.equal(reader.stats.kept, 1);
  store.set({ messages: { t: [1] } });
  const next = reader.read();
  assert.notEqual(next, first);
  assert.deepEqual(next.messages, { t: [1] });
});

test("reading twice for one state does not run the selector again", () => {
  const store = makeStore();
  let runs = 0;
  const reader = createSelectorReader(store.get, () => (s: S) => {
    runs += 1;
    return s.selectedID;
  }, () => Object.is);
  reader.read();
  reader.read();
  assert.equal(runs, 1);
  store.set({ selectedID: "c" });
  assert.equal(reader.read(), "c");
  assert.equal(runs, 2);
});

test("a primitive selector only fires when the value changes", () => {
  const store = makeStore();
  const reader = createSelectorReader(store.get, () => (s: S) => s.selectedID, () => Object.is);
  assert.equal(reader.read(), "a");
  store.set({ search: "q" });
  assert.equal(reader.read(), "a");
  store.set({ selectedID: null });
  assert.equal(reader.read(), null);
});

test("mailbox picks stay put while Settings stays open", () => {
  const held = { conversations: ["a"], selectedID: "a" };
  const next = { conversations: ["b"], selectedID: "b" };
  assert.equal(holdShellPickEqual(held, next, true), true);
});

test("opening Settings still updates a pick that tracks settingsOpen", () => {
  const closed = { settingsOpen: false, conversations: ["a"] };
  const open = { settingsOpen: true, conversations: ["a"] };
  assert.equal(holdShellPickEqual(closed, open, true), false);
});

test("closing Settings applies the mailbox that arrived underneath", () => {
  const held = { settingsOpen: true, conversations: ["a"], selectedID: "a" };
  const next = { settingsOpen: false, conversations: ["b"], selectedID: "b" };
  assert.equal(holdShellPickEqual(held, next, false), false);
});

test("sign-out still reaches the shell while Settings is open", () => {
  const held = { settingsOpen: true, google: { email: "a@x" }, conversations: ["a"] };
  const next = { settingsOpen: true, google: null, conversations: ["a"] };
  assert.equal(holdShellPickEqual(held, next, true), false);
});

test("reset drops a snapshot kept equal for a previous selector meaning", () => {
  const store = makeStore();
  let wanted = "a";
  const reader = createSelectorReader(
    store.get,
    () => (s: S) => ({ id: wanted, messages: s.messages[wanted] }),
    () => (prev, next) => prev.messages === next.messages,
  );
  assert.equal(reader.read().id, "a");
  store.set({ messages: { b: [1] } });
  wanted = "b";
  // Without a reset the reader would keep serving the "a" snapshot.
  reader.reset();
  assert.deepEqual(reader.read(), { id: "b", messages: [1] });
});
