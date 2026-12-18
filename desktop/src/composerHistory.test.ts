import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { createComposerHistory } from "./composerHistory.ts";
import { applySelectionWrap } from "./composerSurround.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  NodeFilter: win.NodeFilter,
  HTMLElement: win.HTMLElement,
  Text: win.Text,
  MutationObserver: win.MutationObserver,
  DocumentFragment: win.DocumentFragment,
});

function editor(text: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.appendChild(document.createTextNode(text));
  document.body.appendChild(root);
  return root;
}

function caret(node: Text, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function select(node: Text, start: number, end: number) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function typeChar(root: HTMLElement, ch: string, history: ReturnType<typeof createComposerHistory>) {
  const text = root.firstChild as Text;
  const offset = window.getSelection()?.getRangeAt(0).startOffset ?? text.length;
  history.expect("type");
  text.insertData(offset, ch);
  caret(text, offset + 1);
  history.flush();
}

test("a typing burst is one undo, and the next word is the next undo", () => {
  const root = editor("");
  const history = createComposerHistory();
  history.attach(root);
  caret(root.firstChild as Text, 0);
  history.flush();

  for (const ch of "hello") typeChar(root, ch, history);
  typeChar(root, " ", history);
  for (const ch of "world") typeChar(root, ch, history);
  assert.equal(root.textContent, "hello world");

  assert.equal(history.undo(root), true);
  assert.equal(root.textContent, "hello ");
  assert.equal(history.undo(root), true);
  assert.equal(root.textContent, "");
  assert.equal(history.redo(root), true);
  assert.equal(root.textContent, "hello ");
  history.detach();
});

test("inline code and a pair wrap are each one undo step", () => {
  const root = editor("say test now");
  const history = createComposerHistory();
  history.attach(root);
  history.flush();
  select(root.firstChild as Text, 4, 8);
  history.expect("edit");
  assert.equal(applySelectionWrap(root, { kind: "code" }), true);
  history.flush();
  assert.equal(root.querySelector("code")?.textContent, "test");

  const codeText = root.querySelector("code")!.firstChild as Text;
  select(codeText, 0, 4);
  history.expect("edit");
  assert.equal(applySelectionWrap(root, { kind: "pair", open: "(", close: ")" }), true);
  history.flush();
  assert.match(root.textContent ?? "", /\(test\)/);

  assert.equal(history.undo(root), true);
  assert.equal(root.textContent, "say test now");
  assert.equal(root.querySelector("code")?.textContent, "test");
  assert.equal(history.undo(root), true);
  assert.equal(root.textContent, "say test now");
  assert.equal(root.querySelector("code"), null);
  history.detach();
});

test("a held drag is one undo step", () => {
  const root = editor("photo");
  const img = document.createElement("img");
  root.appendChild(img);
  const history = createComposerHistory();
  history.attach(root);
  history.hold();
  img.setAttribute("width", "10");
  img.setAttribute("width", "20");
  history.release();
  assert.equal(img.getAttribute("width"), "20");
  assert.equal(history.undo(root), true);
  assert.equal(root.querySelector("img")?.getAttribute("width") ?? null, null);
  assert.equal(history.undo(root), false);
  history.detach();
});
