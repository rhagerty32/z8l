import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { editorPlainText, preserveEditorBreaks } from "./editorSettings.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  NodeFilter: win.NodeFilter,
});

test("blank lines between paragraphs survive as breaks", () => {
  const html = `<div>hey team,</div><div><br></div><div>This is a test message,</div><div><br></div><div>Thanks so much!</div>`;
  assert.equal(editorPlainText(html), "hey team,\n\nThis is a test message,\n\nThanks so much!");
});

test("a newline the editor shows inside a line becomes a real break", () => {
  const html = `<div>hey team,</div><div><br></div><div>This is a test message,\n</div><div>Thanks so much!</div>`;
  const sent = preserveEditorBreaks(html);
  assert.match(sent, /test message,<br>/i);
  assert.doesNotMatch(sent, /test message,\n/);
  assert.equal(editorPlainText(sent), "hey team,\n\nThis is a test message,\n\nThanks so much!");
});

test("two breaks stay a blank line, and a single break stays a single break", () => {
  assert.equal(editorPlainText("hey team,<br><br>This is a test message,<br>Thanks so much!"), "hey team,\n\nThis is a test message,\nThanks so much!");
});

test("html with no newlines is left untouched", () => {
  const html = "<p>hi</p>";
  assert.equal(preserveEditorBreaks(html), html);
  assert.equal(editorPlainText(html), "hi");
});
