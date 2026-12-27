import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const {
  matchRepeatKey,
  eventMatchesVimTrash,
  eventMatchesThreadDeleteKey,
  resetVimTrashTap,
} = await import("./shortcuts.ts");

function key(init: Partial<KeyboardEventInit> & { key: string }): KeyboardEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    ...init,
  } as unknown as KeyboardEvent;
}

test("two D presses in a short window match, a single D does not", () => {
  let state = null;
  const first = matchRepeatKey({ key: "d" }, "d", state, 1000);
  assert.equal(first.match, false);
  assert.deepEqual(first.next, { key: "d", at: 1000 });
  const second = matchRepeatKey({ key: "d" }, "d", first.next, 1200);
  assert.equal(second.match, true);
  assert.equal(second.next, null);
  const late = matchRepeatKey({ key: "d" }, "d", first.next, 2000);
  assert.equal(late.match, false);
  assert.deepEqual(late.next, { key: "d", at: 2000 });
});

test("a D at the 500ms window edge still matches, one millisecond later does not", () => {
  const pending = matchRepeatKey({ key: "d" }, "d", null, 1000).next;
  assert.equal(matchRepeatKey({ key: "d" }, "d", pending, 1500).match, true);
  assert.equal(matchRepeatKey({ key: "d" }, "d", pending, 1501).match, false);
});

test("uppercase D matches the same as d", () => {
  const first = matchRepeatKey({ key: "D" }, "d", null, 1000);
  assert.equal(first.match, false);
  assert.equal(matchRepeatKey({ key: "D" }, "d", first.next, 1100).match, true);
});

test("auto-repeat of the first D does not fire and does not clear the pending tap", () => {
  const first = matchRepeatKey({ key: "d" }, "d", null, 1000);
  const held = matchRepeatKey({ key: "d", repeat: true }, "d", first.next, 1050);
  assert.equal(held.match, false);
  assert.equal(held.next, first.next);
  assert.equal(matchRepeatKey({ key: "d" }, "d", held.next, 1200).match, true);
});

test("a different key or a modifier cancels the pending D", () => {
  const pending = matchRepeatKey({ key: "d" }, "d", null, 1000).next;
  assert.equal(matchRepeatKey({ key: "e" }, "d", pending, 1100).match, false);
  assert.equal(matchRepeatKey({ key: "e" }, "d", pending, 1100).next, null);
  assert.equal(matchRepeatKey({ key: "d", metaKey: true }, "d", pending, 1100).match, false);
  assert.equal(matchRepeatKey({ key: "d", metaKey: true }, "d", pending, 1100).next, null);
  assert.equal(matchRepeatKey({ key: "d", shiftKey: true }, "d", pending, 1100).next, null);
  assert.equal(matchRepeatKey({ key: "d", ctrlKey: true }, "d", pending, 1100).next, null);
  assert.equal(matchRepeatKey({ key: "d", altKey: true }, "d", pending, 1100).next, null);
});

test("eventMatchesVimTrash fires on the second D", () => {
  resetVimTrashTap();
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 1000), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 1300), true);
  resetVimTrashTap();
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 2000), false);
  assert.equal(eventMatchesVimTrash(key({ key: "e" }), 2100), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 2200), false);
});

test("a mismatch after the first D means the next D starts a new sequence", () => {
  resetVimTrashTap();
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 1000), false);
  assert.equal(eventMatchesVimTrash(key({ key: "i" }), 1100), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 1200), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d" }), 1300), true);
});

test("Delete always deletes; Backspace does only on Mac", () => {
  assert.equal(eventMatchesThreadDeleteKey(key({ key: "Delete" })), true);
  assert.equal(eventMatchesThreadDeleteKey(key({ key: "Delete", metaKey: true })), false);
  const nav = globalThis.navigator ?? { platform: "" };
  if (typeof globalThis.navigator === "undefined") {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: nav });
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis.navigator, "platform");
  Object.defineProperty(globalThis.navigator, "platform", { configurable: true, value: "MacIntel" });
  assert.equal(eventMatchesThreadDeleteKey(key({ key: "Backspace" })), true);
  Object.defineProperty(globalThis.navigator, "platform", { configurable: true, value: "Win32" });
  assert.equal(eventMatchesThreadDeleteKey(key({ key: "Backspace" })), false);
  if (previous) Object.defineProperty(globalThis.navigator, "platform", previous);
});
