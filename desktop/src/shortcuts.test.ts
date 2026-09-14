import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  },
});

const { formatShortcut, shortcutKeyParts } = await import("./shortcuts.ts");

test("shortcut chrome always uses Mac glyphs, never Ctrl", () => {
  assert.equal(formatShortcut({ key: "n", meta: true }), "⌘N");
  assert.equal(formatShortcut({ key: "k", meta: true }), "⌘K");
  assert.equal(formatShortcut({ key: "enter", meta: true, shift: true }), "⇧⌘↵");
  assert.equal(formatShortcut({ key: "s", meta: true, ctrl: true }), "⌃⌘S");
  assert.equal(formatShortcut({ key: "r", meta: true, alt: true }), "⌥⌘R");
  assert.deepEqual(shortcutKeyParts({ key: "n", meta: true }), ["⌘", "N"]);
  assert.deepEqual(shortcutKeyParts({ key: "k", meta: true }), ["⌘", "K"]);
  assert.deepEqual(shortcutKeyParts({ key: "1", meta: true, shift: true }), ["⇧", "⌘", "1"]);
  assert.ok(!formatShortcut({ key: "n", meta: true }).includes("Ctrl"));
  assert.ok(!shortcutKeyParts({ key: "n", meta: true }).includes("Ctrl"));
});
