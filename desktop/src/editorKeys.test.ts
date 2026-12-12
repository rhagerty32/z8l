import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { applyEditorKey } from "./editorKeys.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  Range: win.Range,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
  Text: win.Text,
  KeyboardEvent: win.KeyboardEvent,
  Event: win.Event,
});

function editor(html: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.className = "composer-editor";
  root.contentEditable = "true";
  root.innerHTML = html;
  document.body.appendChild(root);
  root.focus();
  return root;
}

function select(node: Node, offset: number, end: Node = node, endOffset = offset) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(end, endOffset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("option-up moves the focused draft line without a keydown", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const two = root.querySelectorAll("div")[1].firstChild!;
  select(two, 1);
  assert.equal(applyEditorKey({ key: "ArrowUp", repeat: false }), true);
  assert.deepEqual([...root.querySelectorAll("div")].map((node) => node.textContent), ["two", "one", "three"]);
});

test("option-up moves the caret line above the blank line", () => {
  const root = editor("this is a test<br><br>test");
  const line = [...root.childNodes].find((node) => node.textContent === "test");
  assert.ok(line);
  select(line, 4);
  assert.equal(applyEditorKey({ key: "ArrowUp", repeat: false }), true);
  const lines = [...root.querySelectorAll("div")].map((node) => node.textContent);
  assert.deepEqual(lines.slice(0, 2), ["this is a test", "test"]);
});

test("option-up moves the line after the caret jumps to the start", () => {
  const root = editor("this is a test<br><br>test");
  const line = [...root.childNodes].find((node) => node.textContent === "test");
  assert.ok(line);
  select(line, 4);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", bubbles: true }));
  const first = root.firstChild;
  assert.ok(first);
  select(first, 0);
  assert.equal(applyEditorKey({ key: "ArrowUp", repeat: false }), true);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
  const lines = [...root.querySelectorAll("div")].map((node) => node.textContent);
  assert.deepEqual(lines.slice(0, 2), ["this is a test", "test"]);
});

test("a highlight survives the chord collapsing it", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div><div>four</div>");
  const divs = root.querySelectorAll("div");
  select(divs[0].firstChild!, 0, divs[2].firstChild!, 3);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", bubbles: true }));
  select(divs[0].firstChild!, 0);
  assert.equal(applyEditorKey({ key: "ArrowDown", repeat: false }), true);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
  assert.deepEqual([...root.querySelectorAll("div")].map((node) => node.textContent), ["four", "one", "two", "three"]);
});

test("a fresh highlight is not replaced by the previous caret", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div><div>four</div>");
  const divs = root.querySelectorAll("div");
  select(divs[1].firstChild!, 0);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", bubbles: true }));
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
  select(divs[0].firstChild!, 0, divs[2].firstChild!, 3);
  assert.equal(applyEditorKey({ key: "ArrowDown", repeat: false }), true);
  assert.deepEqual([...root.querySelectorAll("div")].map((node) => node.textContent), ["four", "one", "two", "three"]);
});

test("option-down moves the focused draft line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  select(root.querySelectorAll("div")[1].firstChild!, 0);
  assert.equal(applyEditorKey({ key: "ArrowDown", repeat: false }), true);
  assert.deepEqual([...root.querySelectorAll("div")].map((node) => node.textContent), ["one", "three", "two"]);
});
