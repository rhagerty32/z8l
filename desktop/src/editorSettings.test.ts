import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { editorPlainText, emailHtmlFromEditor, preserveEditorBreaks, replySuggestionFits } from "./editorSettings.ts";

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

test("a blank line the composer shows is a break Gmail keeps", () => {
  const html = emailHtmlFromEditor("Do drafts look good?\n\nThis is a test");
  assert.match(html, /^<div dir="ltr">/);
  assert.match(html, /Do drafts look good\?<br><br>This is a test/);
  assert.equal(editorPlainText(html), "Do drafts look good?\n\nThis is a test");
});

test("a mention chip becomes a mailto link without editor attributes", () => {
  const html = emailHtmlFromEditor(
    `<a class="z8l-mention" contenteditable="false" spellcheck="false" href="mailto:maya@northline.co" data-mention="maya@northline.co">Maya Chen</a> please`,
  );
  assert.match(html, /mailto:maya@northline.co/);
  assert.match(html, /class="z8l-mention"/);
  assert.match(html, /data-mention="maya@northline.co"/);
  assert.match(html, /Maya Chen/);
  assert.doesNotMatch(html, /contenteditable/i);
  assert.doesNotMatch(html, /spellcheck/i);
});

test("a numbered list hides the reply suggestion, and a blank draft keeps it", () => {
  assert.equal(replySuggestionFits("<div><br></div>"), true);
  assert.equal(replySuggestionFits(""), true);
  assert.equal(replySuggestionFits('<ol style="list-style-type: decimal"><li><br></li></ol>'), false);
  assert.equal(replySuggestionFits("<ul><li><br></li></ul>"), false);
  assert.equal(replySuggestionFits("<div>1. hello</div>"), false);
});

test("a resized photo keeps its width and height in the sent HTML", () => {
  const html = emailHtmlFromEditor(
    `<img src="data:image/png;base64,aaa" alt="shot" width="240" height="120" style="width: 240px; height: auto; max-width: 100%;">`,
  );
  assert.match(html, /width="240"/);
  assert.match(html, /height="120"/);
  assert.match(html, /width: 240px/);
});

test("paragraphs become divs so Gmail does not join the lines", () => {
  const html = emailHtmlFromEditor("<p>Do drafts look good?</p><p><br></p><p>This is a test</p>");
  assert.equal(html.includes("<p"), false);
  assert.match(html, /<div>Do drafts look good\?<\/div><div><br><\/div><div>This is a test<\/div>/);
  assert.equal(editorPlainText(html), "Do drafts look good?\n\nThis is a test");
});
