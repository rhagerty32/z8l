import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { applyComposerLink, normalizeLinkHref, selectionLinkDraft } from "./composerLink.ts";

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

function selectAll(root: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(root);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function caretAt(root: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

test("normalizeLinkHref adds https and rejects javascript", () => {
  assert.equal(normalizeLinkHref("example.com"), "https://example.com");
  assert.equal(normalizeLinkHref("https://example.com/x"), "https://example.com/x");
  assert.equal(normalizeLinkHref("mailto:hi@x.io"), "mailto:hi@x.io");
  assert.equal(normalizeLinkHref("//cdn.example.com/a"), "https://cdn.example.com/a");
  assert.equal(normalizeLinkHref("javascript:alert(1)"), null);
  assert.equal(normalizeLinkHref("  "), null);
});

test("selected text plus a URL becomes a link with that display text", () => {
  const root = editor("Read this");
  selectAll(root);
  assert.equal(selectionLinkDraft(root).text, "Read this");
  assert.equal(applyComposerLink(root, "example.com", ""), true);
  const link = root.querySelector("a");
  assert.equal(link?.getAttribute("href"), "https://example.com");
  assert.equal(link?.textContent, "Read this");
  root.remove();
});

test("typed text and URL insert a link when the caret is collapsed", () => {
  const root = editor();
  caretAt(root);
  assert.equal(applyComposerLink(root, "https://z8l.app", "Z8L"), true);
  const link = root.querySelector("a");
  assert.equal(link?.getAttribute("href"), "https://z8l.app");
  assert.equal(link?.textContent, "Z8L");
  root.remove();
});

test("editing an existing link updates href and optional text", () => {
  const root = editor(`<a href="https://old.example">Old</a>`);
  const existing = root.querySelector("a");
  assert.ok(existing);
  const range = document.createRange();
  range.selectNodeContents(existing!);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  assert.deepEqual(selectionLinkDraft(root), { text: "Old", href: "https://old.example" });
  assert.equal(applyComposerLink(root, "https://new.example", "New"), true);
  assert.equal(root.querySelector("a")?.getAttribute("href"), "https://new.example");
  assert.equal(root.querySelector("a")?.textContent, "New");
  root.remove();
});

test("an empty URL unwraps an existing link", () => {
  const root = editor(`<p>before <a href="https://example.com">linked</a> after</p>`);
  const existing = root.querySelector("a");
  assert.ok(existing);
  const range = document.createRange();
  range.selectNodeContents(existing!);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  assert.equal(applyComposerLink(root, "", ""), true);
  assert.equal(root.querySelector("a"), null);
  assert.match(root.textContent ?? "", /before linked after/);
  root.remove();
});
