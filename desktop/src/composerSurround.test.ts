import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { applySelectionWrap, selectionWrapFromKey, surroundSelection } from "./composerSurround.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  Text: win.Text,
});

function editor(text: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.appendChild(document.createTextNode(text));
  document.body.appendChild(root);
  return root;
}

function select(node: Text, start: number, end: number) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("opening keys pair with their closer, and a backtick is inline code", () => {
  assert.deepEqual(selectionWrapFromKey("(", {}), { kind: "pair", open: "(", close: ")" });
  assert.deepEqual(selectionWrapFromKey("{", {}), { kind: "pair", open: "{", close: "}" });
  assert.deepEqual(selectionWrapFromKey("[", {}), { kind: "pair", open: "[", close: "]" });
  assert.deepEqual(selectionWrapFromKey('"', {}), { kind: "pair", open: '"', close: '"' });
  assert.deepEqual(selectionWrapFromKey("`", {}), { kind: "code" });
  assert.equal(selectionWrapFromKey("(", { meta: true }), null);
  assert.equal(selectionWrapFromKey("a", {}), null);
});

test("a highlight is wrapped and stays highlighted", () => {
  const root = editor("say test now");
  const text = root.firstChild as Text;
  select(text, 4, 8);
  assert.equal(surroundSelection(root, { open: "(", close: ")" }), true);
  assert.equal(root.textContent, "say (test) now");
  assert.equal(window.getSelection()?.toString(), "test");
});

test("a backtick turns the highlight into inline code", () => {
  const root = editor("say test now");
  const text = root.firstChild as Text;
  select(text, 4, 8);
  assert.equal(applySelectionWrap(root, { kind: "code" }), true);
  assert.equal(root.querySelector("code")?.textContent, "test");
  assert.equal(root.textContent, "say test now");
  assert.equal(window.getSelection()?.toString(), "test");
});

test("quotes, braces, and brackets wrap the same way", () => {
  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
    ['"', '"'],
  ] as const) {
    const root = editor("test");
    select(root.firstChild as Text, 0, 4);
    assert.equal(surroundSelection(root, { open, close }), true);
    assert.equal(root.textContent, `${open}test${close}`);
    assert.equal(window.getSelection()?.toString(), "test");
  }
});

test("formatting inside the highlight is kept", () => {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.innerHTML = "say <b>test</b> now";
  document.body.appendChild(root);
  const bold = root.querySelector("b")!;
  const text = bold.firstChild as Text;
  select(text, 0, 4);
  assert.equal(surroundSelection(root, { open: "(", close: ")" }), true);
  assert.equal(root.textContent, "say (test) now");
  assert.equal(window.getSelection()?.toString(), "test");
  assert.match(root.innerHTML, /<b>.*test.*<\/b>/);
});

test("a caret with nothing highlighted is left alone", () => {
  const root = editor("test");
  const text = root.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 2);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  assert.equal(surroundSelection(root, { open: "(", close: ")" }), false);
  assert.equal(root.textContent, "test");
});
