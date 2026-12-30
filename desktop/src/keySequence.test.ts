import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
});

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const { eventMatchesVimTrash, isShortcutOverlayOpen, isTypingTarget, resetVimTrashTap } = await import("./shortcuts.ts");
const { planKeyRoute, surfaceForTarget } = await import("./keyRouter.ts");
const { matchGoTarget } = await import("./goTo.ts");

const goCtx = { inboxSortMode: "z8l" as const, waitingEnabled: true, legacySentMailbox: true };

function key(init: Partial<KeyboardEventInit> & { key: string; target?: EventTarget | null }): KeyboardEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: init.target ?? null,
    ...init,
  } as unknown as KeyboardEvent;
}

function mount(html: string): HTMLElement {
  document.body.replaceChildren();
  document.body.innerHTML = html;
  return document.body;
}

test("a closed Settings keep-alive dialog does not block sequential shortcuts", () => {
  mount(`
    <div class="settings-keepalive" aria-hidden="true" inert="">
      <div class="settings-keepalive-modal" role="dialog" aria-modal="true"></div>
    </div>
    <div class="list-pane"><button class="conv-row">Thread</button></div>
  `);
  assert.equal(document.querySelector("[role='dialog']"), document.querySelector(".settings-keepalive-modal"));
  assert.equal(isShortcutOverlayOpen(), false);
});

test("inert or aria-hidden dialogs do not block shortcuts", () => {
  mount(`<div aria-hidden="true"><div role="dialog"></div></div>`);
  assert.equal(isShortcutOverlayOpen(), false);
  mount(`<div inert=""><div role="alertdialog"></div></div>`);
  assert.equal(isShortcutOverlayOpen(), false);
});

test("an open Settings dialog, menu, or picker does block shortcuts", () => {
  mount(`<div class="settings-overlay"><div class="settings-modal" role="dialog" aria-modal="true"></div></div>`);
  assert.equal(isShortcutOverlayOpen(), true);
  mount(`<div data-z8l-menu=""></div>`);
  assert.equal(isShortcutOverlayOpen(), true);
  mount(`<div data-z8l-picker=""></div>`);
  assert.equal(isShortcutOverlayOpen(), true);
});

test("the live go-to chooser is a real dialog, so delete waits until it closes", () => {
  mount(`<div class="go-hint" role="dialog" aria-modal="true"><div class="go-hint-list" role="listbox"></div></div>`);
  assert.equal(isShortcutOverlayOpen(), true);
});

test("go-to rows stay on the go surface even when they sit in a listbox dialog", () => {
  mount(`
    <div class="go-hint" role="dialog" aria-modal="true">
      <div class="go-hint-list" role="listbox">
        <button class="go-hint-row">Inbox</button>
      </div>
    </div>
  `);
  const row = document.querySelector(".go-hint-row");
  assert.equal(surfaceForTarget(row), "go");
  const none = { meta: false, ctrl: false, alt: false, shift: false, typing: false };
  const pass = (letter: string) =>
    planKeyRoute("go", { ...none, key: letter }, () => false);
  for (const letter of ["i", "s", "d", "t", "j", "x", "u", "g"]) {
    assert.deepEqual(pass(letter), { kind: "pass" }, letter);
  }
});

test("a keep-alive Settings shell is not a router surface", () => {
  mount(`
    <div class="settings-keepalive" aria-hidden="true" inert="">
      <div class="settings-keepalive-modal" role="dialog">
        <button class="settings-nav-row">General</button>
      </div>
    </div>
  `);
  assert.equal(surfaceForTarget(document.querySelector(".settings-nav-row")), null);
});

test("G then I, S, D, T, J, X still resolve to mailboxes", () => {
  assert.equal(matchGoTarget("i", goCtx)?.id, "inbox");
  assert.equal(matchGoTarget("s", goCtx)?.id, "sent");
  assert.equal(matchGoTarget("d", goCtx)?.id, "drafts");
  assert.equal(matchGoTarget("t", goCtx)?.id, "todo");
  assert.equal(matchGoTarget("j", goCtx)?.id, "spam");
  assert.equal(matchGoTarget("x", goCtx)?.id, "trash");
  assert.equal(matchGoTarget("g", goCtx), null);
});

test("dd does not fire while a text field has focus", () => {
  mount(`<input id="box" type="text" />`);
  const input = document.querySelector("#box");
  assert.equal(isTypingTarget(input), true);
  resetVimTrashTap();
  assert.equal(eventMatchesVimTrash(key({ key: "d", target: input }), 1000), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d", target: input }), 1100), false);
});

test("delete consults live overlays, not a raw role=dialog query", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /isShortcutOverlayOpen\(\)/);
  assert.doesNotMatch(app, /\[role='dialog'\]/);
});

test("dd still matches when focus is a list row, not an input", () => {
  mount(`<button class="conv-row">Thread</button>`);
  const row = document.querySelector(".conv-row");
  assert.equal(isTypingTarget(row), false);
  resetVimTrashTap();
  assert.equal(eventMatchesVimTrash(key({ key: "d", target: row }), 1000), false);
  assert.equal(eventMatchesVimTrash(key({ key: "d", target: row }), 1200), true);
});
