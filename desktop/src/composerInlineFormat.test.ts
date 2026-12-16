import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { presetPaint } from "./composeColors.ts";
import {
  applyBackground,
  applyBlockTag,
  applyForeground,
  clearActivePaint,
  clearTypingFormatting,
  emptyInlineFlags,
  insertTextWithFlags,
  paintAtNode,
  toggleInlineFormat,
} from "./composerInlineFormat.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  NodeFilter: win.NodeFilter,
  HTMLElement: win.HTMLElement,
  Text: win.Text,
});

function editor(html = "") {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

function caret(root: HTMLElement, node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  assert.equal(root.contains(node) || node === root, true);
}

test("highlight, callout, warn, and mute apply to the next characters", () => {
  const cases = [
    { id: "highlight" as const, text: "hi" },
    { id: "callout" as const, text: "go" },
    { id: "warn" as const, text: "no" },
    { id: "mute" as const, text: "ps" },
  ];
  for (const item of cases) {
    const root = editor();
    caret(root, root, 0);
    const paint = { ...presetPaint(item.id), code: false, plain: false };
    insertTextWithFlags(root, item.text, { ...emptyInlineFlags }, paint);
    const found = paintAtNode(window.getSelection()!.getRangeAt(0).startContainer, root);
    assert.equal(found.color, paint.color, item.id);
    assert.equal(found.background, paint.background, item.id);
    assert.equal(root.textContent, item.text);
    root.remove();
  }
});

test("code preset wraps the typed text and default does not", () => {
  const root = editor();
  caret(root, root, 0);
  insertTextWithFlags(root, "x", { ...emptyInlineFlags }, { color: null, background: null, code: true, plain: false });
  assert.equal(root.querySelector("code")?.textContent, "x");
  root.remove();

  const plain = editor();
  caret(plain, plain, 0);
  insertTextWithFlags(plain, "y", { ...emptyInlineFlags }, { color: null, background: null, code: false, plain: false });
  assert.equal(plain.querySelector("code"), null);
  assert.equal(plain.textContent, "y");
  plain.remove();
});

test("bold, italic, underline, and strikethrough wrap the next character", () => {
  const root = editor("hello");
  const text = root.firstChild!;
  caret(root, text, 5);
  const flags = { bold: true, italic: true, underline: true, strikethrough: true };
  insertTextWithFlags(root, "!", flags, { color: null, background: null, code: false, plain: false });
  assert.equal(root.querySelector("b i u s, b u i s, s u i b")?.textContent ?? root.querySelector("s")?.textContent, "!");
  assert.match(root.innerHTML, /<b>/);
  assert.match(root.innerHTML, /<i>/);
  assert.match(root.innerHTML, /<u>/);
  assert.match(root.innerHTML, /<s>/);
  root.remove();
});

test("a collapsed bold toggle is what the next character uses", () => {
  const root = editor();
  caret(root, root, 0);
  const next = toggleInlineFormat(root, "bold", { ...emptyInlineFlags });
  assert.equal(next.bold, true);
  insertTextWithFlags(root, "A", next, { color: null, background: null, code: false, plain: false });
  assert.equal(root.querySelector("b")?.textContent, "A");
  root.remove();
});

test("highlight preset paints a selection even with no text color", () => {
  const root = editor("word");
  const text = root.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 4);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  const paint = presetPaint("highlight");
  applyForeground(root, paint.color);
  applyBackground(root, paint.background);
  const painted = paintAtNode(root.querySelector("span")?.firstChild ?? root, root);
  assert.equal(painted.background, "#fff59e");
  assert.equal(painted.color, null);
  assert.equal(root.textContent, "word");
  root.remove();
});

test("clearing typing at the end of a highlight keeps the typed text", () => {
  const root = editor();
  const span = document.createElement("span");
  span.style.backgroundColor = "#fff59e";
  span.textContent = "testing";
  root.appendChild(span);
  caret(root, span.firstChild!, 7);
  clearTypingFormatting(root);
  assert.equal(root.querySelector("span")?.textContent, "testing");
  assert.equal(paintAtNode(root.querySelector("span")!.firstChild!, root).background, "#fff59e");
  const caretRange = window.getSelection()!.getRangeAt(0);
  assert.equal(paintAtNode(caretRange.startContainer, root).background, null);
  root.remove();
});

test("clearing paint removes the highlight the caret is in", () => {
  const root = editor();
  const span = document.createElement("span");
  span.style.backgroundColor = "#fff59e";
  span.textContent = "testing";
  root.appendChild(span);
  caret(root, span.firstChild!, 3);
  clearActivePaint(root);
  assert.equal(root.textContent, "testing");
  assert.equal(root.querySelector("[style]") , null);
  assert.equal(paintAtNode(root.firstChild!, root).background, null);
  root.remove();
});

test("text color and highlight paint a selection", () => {
  const root = editor("word");
  const text = root.firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 4);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  applyForeground(root, "#d12e2e");
  applyBackground(root, "#fff59e");
  const painted = paintAtNode(root.querySelector("span")?.firstChild ?? root, root);
  assert.equal(painted.color, "#d12e2e");
  assert.equal(painted.background, "#fff59e");
  root.remove();
});

function selectContents(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("a second toggle removes bold, italic, underline, and strike", () => {
  const root = editor("<b>bold</b> <i>italic</i> <u>line</u> <s>strike</s>");
  for (const [tag, kind] of [
    ["b", "bold"],
    ["i", "italic"],
    ["u", "underline"],
    ["s", "strikethrough"],
  ] as const) {
    const el = root.querySelector(tag);
    assert.ok(el);
    selectContents(el);
    toggleInlineFormat(root, kind, { ...emptyInlineFlags, [kind]: true });
    assert.equal(root.querySelector(tag), null);
  }
  assert.equal(root.textContent, "bold italic line strike");
  root.remove();
});

function selectRange(node: Node, start: number, end: number) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("a partial selection leaves the rest of the format in place", () => {
  const root = editor("<b>hello</b>");
  const text = root.querySelector("b")!.firstChild as Text;
  selectRange(text, 1, 4);
  toggleInlineFormat(root, "bold", { ...emptyInlineFlags, bold: true });
  assert.equal(root.textContent, "hello");
  const bold = [...root.querySelectorAll("b")].map((el) => el.textContent);
  assert.deepEqual(bold, ["h", "o"]);
  root.remove();
});

test("the end of a formatted run can turn off by itself", () => {
  const root = editor("<b>hello</b>");
  selectRange(root.querySelector("b")!.firstChild!, 2, 5);
  toggleInlineFormat(root, "bold", { ...emptyInlineFlags, bold: true });
  assert.equal(root.textContent, "hello");
  assert.deepEqual([...root.querySelectorAll("b")].map((el) => el.textContent), ["he"]);
  root.remove();
});

test("the start of a formatted run can turn off by itself", () => {
  const root = editor("<u>hello</u>");
  selectRange(root.querySelector("u")!.firstChild!, 0, 2);
  toggleInlineFormat(root, "underline", { ...emptyInlineFlags, underline: true });
  assert.equal(root.textContent, "hello");
  assert.deepEqual([...root.querySelectorAll("u")].map((el) => el.textContent), ["llo"]);
  root.remove();
});

test("bold and color on one tag keep the color", () => {
  const root = editor('<b style="color: red">word</b>');
  selectContents(root.querySelector("b")!);
  toggleInlineFormat(root, "bold", { ...emptyInlineFlags, bold: true });
  assert.equal(root.querySelector("b"), null);
  assert.match(root.innerHTML.toLowerCase(), /color/);
  assert.equal(root.textContent, "word");
  root.remove();
});

test("styled bold and underline come off the selection", () => {
  const root = editor('<span style="font-weight: bold; text-decoration: underline">word</span>');
  const span = root.querySelector("span")!;
  selectContents(span);
  toggleInlineFormat(root, "bold", { ...emptyInlineFlags, bold: true });
  assert.doesNotMatch(root.innerHTML.toLowerCase(), /font-weight/);
  assert.match(root.innerHTML.toLowerCase(), /underline/);
  const left = root.querySelector("span") ?? root;
  selectContents(left);
  toggleInlineFormat(root, "underline", { ...emptyInlineFlags, underline: true });
  assert.equal(root.querySelector("span"), null);
  assert.doesNotMatch(root.innerHTML.toLowerCase(), /text-decoration/);
  assert.equal(root.textContent, "word");
  root.remove();
});

test("size turns the current block into that heading", () => {
  const empty = editor();
  caret(empty, empty, 0);
  applyBlockTag(empty, "h1");
  assert.equal(empty.firstElementChild?.tagName, "H1");
  empty.remove();

  const line = editor("<div>Hello</div>");
  const text = line.querySelector("div")!.firstChild!;
  caret(line, text, 2);
  applyBlockTag(line, "h2");
  assert.equal(line.querySelector("h2")?.textContent, "Hello");
  assert.equal(window.getSelection()?.getRangeAt(0).startOffset, 2);
  line.remove();
});
