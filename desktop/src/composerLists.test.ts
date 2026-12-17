import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { tryMarkdownTyping } from "./composerMarkdown.ts";
import {
  adjustComposerLists,
  continueComposerList,
  listMarker,
} from "./composerLists.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  NodeFilter: win.NodeFilter,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
  Text: win.Text,
  DocumentFragment: win.DocumentFragment,
});

function editor(html: string) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

function caret(node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function textNode(root: HTMLElement): Text {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const node = walker.nextNode();
  assert.ok(node);
  return node as Text;
}

test("list markers are a dash or a number", () => {
  assert.deepEqual(listMarker("-"), { kind: "ul" });
  assert.deepEqual(listMarker("*"), { kind: "ul" });
  assert.deepEqual(listMarker("1."), { kind: "ol", start: 1 });
  assert.deepEqual(listMarker("12)"), { kind: "ol", start: 12 });
  assert.equal(listMarker("1.2"), null);
  assert.equal(listMarker("hello"), null);
});

test("typing - space becomes an indented bullet list", () => {
  const root = editor("<div>-</div>");
  const text = textNode(root);
  caret(text, text.data.length);
  assert.equal(tryMarkdownTyping(root, " "), true);
  const list = root.querySelector("ul");
  assert.ok(list);
  assert.equal(list.style.listStyleType, "disc");
  assert.equal(list.style.paddingLeft, "1.4em");
  assert.equal(list.style.listStylePosition, "inside");
  assert.equal(list.querySelectorAll("li").length, 1);
  assert.equal(root.querySelector("div"), null);
});

test("typing 1. space becomes a numbered list, and a later number keeps its start", () => {
  const root = editor("<div>3.</div>");
  const text = textNode(root);
  caret(text, text.data.length);
  assert.equal(tryMarkdownTyping(root, " "), true);
  const list = root.querySelector("ol");
  assert.ok(list);
  assert.equal(list.style.listStyleType, "decimal");
  assert.equal(list.style.paddingLeft, "1.4em");
  assert.equal(list.style.listStylePosition, "inside");
  assert.equal(list.getAttribute("start"), "3");
});

test("a second bullet joins the list already on the page", () => {
  const root = editor("<ul><li>one</li></ul><div>-</div>");
  const text = textNode(root.querySelector("div")!);
  caret(text, text.data.length);
  assert.equal(tryMarkdownTyping(root, " "), true);
  assert.equal(root.querySelectorAll("ul").length, 1);
  assert.equal(root.querySelectorAll("li").length, 2);
});

test("tab in a bullet list nests an open circle, and tab in a numbered list nests letters", () => {
  const bullets = editor("<ul><li>one</li><li>two</li></ul>");
  caret(textNode(bullets.querySelectorAll("li")[1]!), 1);
  assert.ok(adjustComposerLists(bullets, 1));
  const nested = bullets.querySelector("ul ul");
  assert.ok(nested);
  assert.equal(nested.style.listStyleType, "circle");
  assert.equal(nested.textContent, "two");

  const numbers = editor("<ol><li>one</li><li>two</li></ol>");
  caret(textNode(numbers.querySelectorAll("li")[1]!), 1);
  assert.ok(adjustComposerLists(numbers, 1));
  const letters = numbers.querySelector("ol ol");
  assert.ok(letters);
  assert.equal(letters.style.listStyleType, "lower-alpha");
});

test("indenting a nested bullet one more level uses a square, and outdent walks back", () => {
  const root = editor("<ul><li>one</li><li>two</li><li>three</li></ul>");
  const item = (label: string) => {
    const found = [...root.querySelectorAll("li")].find((li) => li.childNodes[0]?.textContent === label);
    assert.ok(found, label);
    return found;
  };
  caret(textNode(item("two")), 1);
  assert.ok(adjustComposerLists(root, 1));
  caret(textNode(item("three")), 1);
  assert.ok(adjustComposerLists(root, 1));
  assert.equal(item("three").parentElement?.style.listStyleType, "circle");
  assert.ok(adjustComposerLists(root, 1));
  assert.equal(item("three").parentElement?.style.listStyleType, "square");
  assert.ok(adjustComposerLists(root, -1));
  assert.equal(item("three").parentElement?.style.listStyleType, "circle");
});

test("outdent at the top level leaves the item as a paragraph", () => {
  const root = editor("<ul><li>one</li><li>two</li></ul>");
  const two = root.querySelectorAll("li")[1]!;
  caret(textNode(two), 1);
  assert.ok(adjustComposerLists(root, -1));
  assert.equal(root.querySelectorAll("li").length, 1);
  assert.equal(root.querySelector("div")?.textContent, "two");
});

test("the first item cannot indent, but tab is still taken by the list", () => {
  const root = editor("<ul><li>only</li></ul>");
  caret(textNode(root), 1);
  assert.ok(adjustComposerLists(root, 1));
  assert.equal(root.querySelector("ul ul"), null);
});

test("outdent leaves the caret in the item that moved", () => {
  const root = editor("<ul><li>test<ul><li>tes</li></ul></li></ul>");
  const nested = root.querySelector("ul ul li");
  const inner = root.querySelector("ul ul");
  assert.ok(nested);
  assert.ok(inner);
  caret(inner, 1);
  const restore = adjustComposerLists(root, -1);
  assert.ok(restore);
  restore();
  const selection = window.getSelection();
  assert.equal(selection?.getRangeAt(0).startContainer.textContent, "tes");
  assert.equal(nested.parentElement, root.querySelector("ul"));
  assert.equal(root.querySelector("ul ul"), null);
});

test("enter continues a list and an empty item leaves it", () => {
  const root = editor("<ul><li>hello</li></ul>");
  const text = textNode(root);
  caret(text, 3);
  assert.equal(continueComposerList(root), true);
  const items = [...root.querySelectorAll("li")];
  assert.equal(items.length, 2);
  assert.equal(items[0]?.textContent, "hel");
  assert.equal(items[1]?.textContent, "lo");

  caret(items[1]!, 0);
  items[1]!.textContent = "";
  items[1]!.appendChild(document.createElement("br"));
  caret(items[1]!, 0);
  assert.equal(continueComposerList(root), true);
  assert.equal(root.querySelectorAll("li").length, 1);
  assert.ok(root.querySelector("div"));
});

test("enter on an empty nested item steps out one level", () => {
  const root = editor("<ul><li>parent<ul><li><br></li></ul></li></ul>");
  const nested = root.querySelector("ul ul li");
  assert.ok(nested);
  caret(nested, 0);
  assert.equal(continueComposerList(root), true);
  assert.equal(root.querySelector("ul ul"), null);
  assert.equal(root.querySelectorAll(":scope > ul > li").length, 2);
});
