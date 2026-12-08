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
  const second = matchRepeatKey({ key: "d" }, "d", first.next, 1200);
  assert.equal(second.match, true);
  const late = matchRepeatKey({ key: "d" }, "d", first.next, 2000);
  assert.equal(late.match, false);
});

test("a different key or a modifier cancels the pending D", () => {
  const pending = matchRepeatKey({ key: "d" }, "d", null, 1000).next;
  assert.equal(matchRepeatKey({ key: "e" }, "d", pending, 1100).match, false);
  assert.equal(matchRepeatKey({ key: "d", metaKey: true }, "d", pending, 1100).match, false);
  assert.equal(matchRepeatKey({ key: "d", shiftKey: true }, "d", pending, 1100).next, null);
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
