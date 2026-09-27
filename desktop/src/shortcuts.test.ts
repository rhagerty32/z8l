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

const { formatShortcut, shortcutKeyParts, SHORTCUTS } = await import("./shortcuts.ts");

test("send is ⌘↵ by default; Enter is not send", () => {
  const send = SHORTCUTS.find((item) => item.id === "send");
  const newline = SHORTCUTS.find((item) => item.id === "newLine");
  const later = SHORTCUTS.find((item) => item.id === "scheduleSend");
  const alt = SHORTCUTS.find((item) => item.id === "sendAlternate");
  assert.deepEqual(send?.default, { key: "enter", meta: true });
  assert.deepEqual(newline?.default, { key: "enter", shift: true });
  assert.deepEqual(later?.default, { key: "enter", meta: true, alt: true });
  const reviewSend = SHORTCUTS.find((item) => item.id === "sendWithReview");
  const toggleReview = SHORTCUTS.find((item) => item.id === "toggleReview");
  assert.deepEqual(reviewSend?.default, { key: "enter", meta: true, shift: true });
  assert.deepEqual(toggleReview?.default, { key: "r", meta: true, shift: true });
  assert.equal(formatShortcut(reviewSend!.default), "⇧⌘↵");
  assert.equal(formatShortcut(toggleReview!.default), "⇧⌘R");
  assert.equal(alt?.default.key, "");
});

test("conversation actions opens with period and no modifiers", () => {
  const item = SHORTCUTS.find((shortcut) => shortcut.id === "openConversationMenu");
  assert.ok(item);
  assert.equal(item.section, "conversation");
  assert.equal(item.label, "Conversation actions");
  assert.match(item.description, /selected or focused/);
  assert.deepEqual(item.default, { key: "." });
  assert.equal(formatShortcut(item.default), ".");
  assert.deepEqual(shortcutKeyParts(item.default), ["."]);
  assert.equal(formatShortcut(item.default).includes("Ctrl"), false);
});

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
