import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  groupMenuItems,
  menuAccelerator,
  hasShortcutPrefs,
  readShortcutPrefs,
  sanitizeMenuItems,
  sanitizeShortcutPrefs,
  toAccelerator,
  writeShortcutPrefs,
} from "./shortcutPrefs.js";

function tempPrefs(initial?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-shortcuts-"));
  const file = path.join(dir, "prefs.json");
  if (initial !== undefined) fs.writeFileSync(file, JSON.stringify(initial));
  return file;
}

test("a missing or corrupt prefs file reads as empty shortcuts", () => {
  const missing = tempPrefs();
  assert.deepEqual(readShortcutPrefs(missing), { version: 1, bindings: {}, labels: {} });
  assert.equal(hasShortcutPrefs(missing), false);
  const corrupt = tempPrefs();
  fs.writeFileSync(corrupt, "{not json");
  assert.deepEqual(readShortcutPrefs(corrupt).bindings, {});
});

test("sanitize keeps well-formed bindings and drops everything else", () => {
  const clean = sanitizeShortcutPrefs({
    bindings: {
      archive: { key: "x", meta: true, shift: "yes", extra: 1 },
      unbound: { key: "" },
      bad: { key: 3 },
      long: { key: "x".repeat(40) },
      __proto__: { key: "p" },
    },
    labels: { Label_1: { key: "f7", alt: true }, nope: "x" },
  });
  assert.deepEqual(clean.bindings, { archive: { key: "x", meta: true }, unbound: { key: "" } });
  assert.deepEqual(clean.labels, { Label_1: { key: "f7", alt: true } });
  assert.deepEqual(sanitizeShortcutPrefs("junk"), { version: 1, bindings: {}, labels: {} });
});

test("write then read returns the same shortcuts, and other prefs survive", () => {
  const file = tempPrefs({ theme: "dark", signature: { blocks: [1, 2] } });
  const shortcuts = {
    version: 1,
    bindings: { archive: { key: "x", alt: true }, mute: { key: "" } },
    labels: { Label_9: { key: "9", meta: true } },
  };
  writeShortcutPrefs(file, shortcuts);
  assert.equal(hasShortcutPrefs(file), true);
  assert.deepEqual(readShortcutPrefs(file), shortcuts);
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(raw.theme, "dark");
  assert.deepEqual(raw.signature, { blocks: [1, 2] });
  // A second write replaces shortcuts and still keeps the rest.
  writeShortcutPrefs(file, { version: 1, bindings: {}, labels: {} });
  assert.deepEqual(readShortcutPrefs(file).bindings, {});
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).theme, "dark");
});

test("the prefs file is private to the user", { skip: process.platform === "win32" }, () => {
  const file = tempPrefs();
  writeShortcutPrefs(file, { bindings: {} });
  assert.equal(fs.statSync(file).mode & 0o077, 0);
});

test("accelerators use Electron names and are null when there is nothing to show", () => {
  assert.equal(toAccelerator({ key: "n", meta: true }), "Cmd+N");
  assert.equal(toAccelerator({ key: "enter", meta: true, shift: true }), "Shift+Cmd+Return");
  assert.equal(toAccelerator({ key: "ArrowDown", alt: true }), "Alt+Down");
  assert.equal(toAccelerator({ key: "f9" }), "F9");
  assert.equal(toAccelerator({ key: "e" }), "E");
  assert.equal(toAccelerator({ key: "," , meta: true }), "Cmd+,");
  assert.equal(toAccelerator({ key: "" }), null);
  assert.equal(toAccelerator(null), null);
  assert.equal(toAccelerator({ key: "dead" }), null);
});

test("menu items are validated, then grouped in the order they arrived", () => {
  const items = sanitizeMenuItems([
    { group: "Go", id: "goKeyInbox", label: "Inbox", binding: { key: "i" } },
    { group: "Mail", id: "compose", label: "New message", binding: { key: "n", meta: true } },
    { group: "Go", id: "goKeySent", label: "Sent", binding: { key: "" } },
    { group: "", id: "bad", label: "x", binding: null },
    "junk",
  ]);
  assert.equal(items.length, 3);
  const groups = groupMenuItems(items, "linux");
  assert.deepEqual(groups.map((g) => g.label), ["Go", "Mail"]);
  assert.deepEqual(groups[0].items.map((i) => i.accelerator), ["I", null]);
  assert.equal(groups[1].items[0].accelerator, "Cmd+N");
  assert.deepEqual(sanitizeMenuItems("nope"), []);
});

test("on macOS only chords with Cmd or Ctrl (or a function key) become real accelerators", () => {
  const items = sanitizeMenuItems([
    { group: "Mail", id: "reply", label: "Reply", binding: { key: "r" } },
    { group: "Mail", id: "mark", label: "Mark spam", binding: { key: "1", shift: true } },
    { group: "Mail", id: "alt", label: "Next", binding: { key: "ArrowDown", alt: true } },
    { group: "Mail", id: "compose", label: "New message", binding: { key: "n", meta: true } },
    { group: "Mail", id: "ctl", label: "Compose", binding: { key: "n", ctrl: true } },
    { group: "Mail", id: "fn", label: "Refresh", binding: { key: "f5" } },
    { group: "Mail", id: "none", label: "Unbound", binding: { key: "" } },
  ]);
  const mac = groupMenuItems(items, "darwin")[0].items;
  assert.deepEqual(mac.map((i) => i.accelerator), [null, null, null, "Cmd+N", "Ctrl+N", "F5", null]);
  assert.deepEqual(mac.map((i) => i.hint), ["R", "⇧1", "⌥↓", null, null, null, null]);
  const other = groupMenuItems(items, "linux")[0].items;
  assert.deepEqual(other.map((i) => i.accelerator), ["R", "Shift+1", "Alt+Down", "Cmd+N", "Ctrl+N", "F5", null]);
  assert.ok(other.every((i) => i.hint === null));
});

test("a bare letter is never a macOS accelerator, so typing cannot highlight the menu", () => {
  for (const key of "abcdefghijklmnopqrstuvwxyz0123456789#!".split("")) {
    assert.equal(menuAccelerator({ key }, "darwin").accelerator, null, key);
    assert.equal(menuAccelerator({ key, shift: true }, "darwin").accelerator, null, key);
  }
});
