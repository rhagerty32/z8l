import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { moveComposerLines } from "./composerLines.ts";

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
});

function editor(html: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

function texts(root: HTMLElement): string[] {
  return [...root.querySelectorAll("div")].map((node) => node.textContent ?? "");
}

function select(start: Node, startOffset: number, end: Node = start, endOffset = startOffset) {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("option-up moves the caret's line above the previous line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const two = root.querySelectorAll("div")[1].firstChild!;
  select(two, 1);
  assert.ok(moveComposerLines(root, -1));
  assert.deepEqual(texts(root), ["two", "one", "three"]);
});

test("option-down moves the caret's line below the next line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const two = root.querySelectorAll("div")[1].firstChild!;
  select(two, 0);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(texts(root), ["one", "three", "two"]);
});

test("a selection moves every line that contains selected text", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div><div>four</div>");
  const divs = root.querySelectorAll("div");
  select(divs[0].firstChild!, 2, divs[2].firstChild!, 2);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(texts(root), ["four", "one", "two", "three"]);
});

test("a selection that ends at the start of the next line does not take that line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const divs = root.querySelectorAll("div");
  select(divs[0].firstChild!, 0, divs[1].firstChild!, 0);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(texts(root), ["two", "one", "three"]);
});

test("the first line of a contenteditable, stored as a text node, still moves with the divs below it", () => {
  const root = editor("one<div>two</div><div>three</div>");
  const two = root.querySelectorAll("div")[0].firstChild!;
  select(two, 0);
  assert.ok(moveComposerLines(root, -1));
  assert.equal(root.childNodes[0].textContent, "two");
  assert.equal(root.childNodes[1].textContent, "one");
});

test("selecting whole blocks by child index moves each selected line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  select(root, 0, root, 2);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(texts(root), ["three", "one", "two"]);
});

test("a caret parked on the editor follows the line it moves", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  select(root, 1);
  assert.ok(moveComposerLines(root, -1));
  const range = window.getSelection()?.getRangeAt(0);
  assert.equal(root.firstElementChild?.textContent, "two");
  assert.equal(root.firstElementChild?.contains(range?.startContainer ?? null), true);
});

test("a multi-line selection stays on the moved lines", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const divs = root.querySelectorAll("div");
  select(divs[0].firstChild!, 1, divs[1].firstChild!, 2);
  assert.ok(moveComposerLines(root, 1));
  const range = window.getSelection()?.getRangeAt(0);
  assert.equal(range?.startContainer, divs[0].firstChild);
  assert.equal(range?.startOffset, 1);
  assert.equal(range?.endContainer, divs[1].firstChild);
  assert.equal(range?.endOffset, 2);
  assert.deepEqual(texts(root), ["three", "one", "two"]);
});

test("the caret stays in the moved line", () => {
  const root = editor("<div>one</div><div>two</div><div>three</div>");
  const two = root.querySelectorAll("div")[1].firstChild as Text;
  select(two, 2);
  assert.ok(moveComposerLines(root, -1));
  const range = window.getSelection()?.getRangeAt(0);
  assert.equal(range?.startContainer, two);
  assert.equal(range?.startOffset, 2);
  assert.equal(range?.collapsed, true);
});

test("list items reorder, and a numbered item gives up a pinned value", () => {
  const root = editor("<ol><li>a</li><li value=\"9\">b</li><li>c</li></ol>");
  const items = () => [...root.querySelectorAll("li")];
  select(items()[1].firstChild!, 1);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(items().map((li) => li.textContent), ["a", "c", "b"]);
  assert.equal(root.querySelectorAll("ol").length, 1);
  assert.equal(items()[2].getAttribute("value"), null);
});

test("moving past the end of a list lifts the item out, and moving in joins the list", () => {
  const out = editor("<ul><li>a</li><li>b</li></ul><div>post</div>");
  select(out.querySelectorAll("li")[1].firstChild!, 0);
  assert.ok(moveComposerLines(out, 1));
  assert.equal(out.children[1]?.tagName, "DIV");
  assert.equal(out.children[1]?.textContent, "b");
  assert.equal(out.children[1]?.previousElementSibling?.tagName, "UL");
  assert.deepEqual([...out.querySelectorAll("li")].map((li) => li.textContent), ["a"]);

  const into = editor("<div>pre</div><ul><li>a</li></ul>");
  select(into.querySelector("div")!.firstChild!, 0);
  assert.ok(moveComposerLines(into, 1));
  assert.equal(into.querySelector("div"), null);
  assert.deepEqual([...into.querySelectorAll("li")].map((li) => li.textContent), ["pre", "a"]);

  const fromBelow = editor("<ul><li>a</li></ul><div>post</div>");
  select(fromBelow.querySelector("div")!.firstChild!, 1);
  assert.ok(moveComposerLines(fromBelow, -1));
  assert.equal(fromBelow.querySelector("div"), null);
  assert.deepEqual([...fromBelow.querySelectorAll("li")].map((li) => li.textContent), ["a", "post"]);
});

test("moving out the top of a list places the item before it", () => {
  const root = editor("<ol><li>a</li><li>b</li></ol>");
  const first = root.querySelector("li")!;
  select(first.firstChild!, 0);
  assert.ok(moveComposerLines(root, -1));
  assert.equal(root.firstElementChild?.tagName, "DIV");
  assert.equal(root.firstElementChild?.textContent, "a");
  assert.deepEqual([...root.querySelectorAll("li")].map((li) => li.textContent), ["b"]);
});

test("moving past the end of a nested list joins the list outside it", () => {
  const root = editor("<ul><li>a<ul><li>a1</li><li>a2</li></ul></li><li>b</li></ul>");
  const nested = [...root.querySelectorAll("li")].find((li) => li.textContent === "a2")!;
  select(nested.firstChild!, 1);
  assert.ok(moveComposerLines(root, 1));
  const labels = [...root.querySelectorAll("li")].filter((li) => !li.querySelector("li")).map((li) => li.textContent);
  assert.deepEqual(labels, ["a1", "a2", "b"]);
  assert.equal(nested.parentElement, root.querySelector("ul"));
});

test("breaks inside one block are lines, and a trailing break is not an extra line", () => {
  const root = editor("<div>one<br>two<br>three</div>");
  const two = [...root.querySelectorAll("*")].flatMap((el) => [...el.childNodes]).find((node) => node.textContent === "two");
  assert.ok(two);
  select(two, 1);
  assert.ok(moveComposerLines(root, -1));
  assert.deepEqual(texts(root), ["two", "one", "three"]);

  const single = editor("<div>only<br></div>");
  select(single.querySelector("div")!.firstChild!, 1);
  assert.equal(moveComposerLines(single, 1), null);
  assert.equal(single.textContent, "only");
});

test("breaks written straight into the draft still move", () => {
  const root = editor("one<br>two<br>three");
  const two = [...root.childNodes].find((node) => node.textContent === "two");
  assert.ok(two);
  select(two, 0);
  assert.ok(moveComposerLines(root, 1));
  assert.deepEqual(texts(root), ["one", "three", "two"]);
});

test("a newline inside the text is a line", () => {
  const root = editor("");
  root.appendChild(document.createTextNode("this is a test\n\ntest"));
  const text = root.firstChild!;
  select(text, "this is a test\n\n".length);
  assert.ok(moveComposerLines(root, -1));
  assert.deepEqual(texts(root).slice(0, 2), ["this is a test", "test"]);
});

test("separate newline text nodes still move the caret line up", () => {
  const root = editor("");
  root.append(
    document.createTextNode("test"),
    document.createTextNode("\n\n"),
    document.createTextNode("test"),
  );
  select(root.childNodes[2], 4);
  assert.ok(moveComposerLines(root, -1));
  assert.deepEqual(texts(root).slice(0, 2), ["test", "test"]);
});

test("the first line cannot move up and the last line cannot move down", () => {
  const root = editor("<div>one</div><div>two</div>");
  select(root.querySelector("div")!.firstChild!, 0);
  assert.equal(moveComposerLines(root, -1), null);
  assert.deepEqual(texts(root), ["one", "two"]);
  select(root.querySelectorAll("div")[1].firstChild!, 0);
  assert.equal(moveComposerLines(root, 1), null);
  assert.deepEqual(texts(root), ["one", "two"]);
});
