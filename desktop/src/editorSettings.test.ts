import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { editorPlainText, emailHtmlFromEditor, outgoingPlainText, preserveEditorBreaks, replySuggestionFits } from "./editorSettings.ts";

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

// ---- Formatting fidelity: what was typed is what arrives ----
// Composer HTML shape: one div per line, <div><br></div> for a blank line.

test("outgoing plain text mirrors single newlines and 2-3 blank-line gaps exactly", () => {
  assert.equal(outgoingPlainText("<div>one</div><div>two</div>"), "one\ntwo");
  assert.equal(
    outgoingPlainText("<div>one</div><div><br></div><div>two</div>"),
    "one\n\ntwo",
  );
  assert.equal(
    outgoingPlainText("<div>one</div><div><br></div><div><br></div><div>two</div>"),
    "one\n\n\ntwo",
  );
  assert.equal(
    outgoingPlainText("<div>one</div><div><br></div><div><br></div><div><br></div><div>two</div>"),
    "one\n\n\n\ntwo",
  );
  assert.equal(outgoingPlainText("one<br>two<br><br>three"), "one\ntwo\n\nthree");
});

test("outgoing plain text keeps leading and trailing blank lines", () => {
  assert.equal(outgoingPlainText("<div><br></div><div>hi</div>"), "\nhi");
  assert.equal(outgoingPlainText("<div><br></div><div><br></div><div>hi</div>"), "\n\nhi");
  assert.equal(outgoingPlainText("<div>hi</div><div><br></div>"), "hi\n");
  assert.equal(outgoingPlainText("<div>hi</div><div><br></div><div><br></div>"), "hi\n\n");
  assert.equal(outgoingPlainText("<div>hi</div>"), "hi", "no structural trailing newline added");
});

test("outgoing plain text keeps trailing spaces, tabs, and indentation", () => {
  assert.equal(outgoingPlainText("<div>hi   </div><div>there</div>"), "hi   \nthere");
  assert.equal(outgoingPlainText("<div>\tindented</div><div>  two spaces</div>"), "\tindented\n  two spaces");
  assert.equal(outgoingPlainText("<div>a    b</div>"), "a    b");
});

test("outgoing plain text keeps list markers, numbering, nesting, and quote prefixes", () => {
  assert.equal(
    outgoingPlainText("<ul><li>one</li><li>two</li></ul>"),
    "- one\n- two",
  );
  assert.equal(
    outgoingPlainText('<ol start="3"><li>three</li><li>four</li></ol>'),
    "3. three\n4. four",
  );
  assert.equal(
    outgoingPlainText("<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>"),
    "- one\n  - nested\n- two",
  );
  assert.equal(
    outgoingPlainText("<div>before</div><blockquote><div>quoted</div><div><br></div><div>more</div></blockquote><div>after</div>"),
    "before\n> quoted\n>\n> more\nafter",
  );
});

test("outgoing plain text keeps link URLs and mention addresses", () => {
  assert.equal(
    outgoingPlainText('<div>see <a href="https://example.com/docs">the docs</a> please</div>'),
    "see the docs (https://example.com/docs) please",
  );
  assert.equal(
    outgoingPlainText('<div><a href="https://example.com">https://example.com</a></div>'),
    "https://example.com",
    "no duplication when text is the URL",
  );
  assert.equal(
    outgoingPlainText('<div><a href="mailto:maya@northline.co">Maya Chen</a> please</div>'),
    "Maya Chen <maya@northline.co> please",
  );
});

test("outgoing plain text keeps long lines and emoji/unicode byte-exact", () => {
  const long = "x".repeat(2000);
  assert.equal(outgoingPlainText(`<div>${long}</div>`), long);
  assert.equal(outgoingPlainText("<div>héllo 🌍 — ünïcode ✓</div>"), "héllo 🌍 — ünïcode ✓");
});

test("email HTML keeps leading/trailing blank lines as blank divs", () => {
  const html = emailHtmlFromEditor("<div><br></div><div>hi</div><div><br></div><div><br></div>");
  assert.match(html, /<div dir="ltr"><div><br><\/div><div>hi<\/div><div><br><\/div><div><br><\/div><\/div>/);
  assert.equal(outgoingPlainText(html), "\nhi\n\n", "HTML and plain parts agree on the gaps");
});

test("email HTML asks for pre-wrap only when tabs/indentation/trailing spaces need it", () => {
  assert.doesNotMatch(emailHtmlFromEditor("<div>plain line</div>"), /pre-wrap/);
  assert.match(emailHtmlFromEditor("<div>\tindented</div>"), /white-space:pre-wrap/);
  assert.match(emailHtmlFromEditor("<div>  indented</div>"), /white-space:pre-wrap/);
  assert.match(emailHtmlFromEditor("<div>trailing   </div>"), /white-space:pre-wrap/);
  assert.match(emailHtmlFromEditor("<div>a    b</div>"), /white-space:pre-wrap/);
});

test("email HTML preserves 2-3 blank-line gaps and single newlines", () => {
  const html = emailHtmlFromEditor(
    "<div>one</div><div>two</div><div><br></div><div><br></div><div>three</div>",
  );
  assert.equal(
    outgoingPlainText(html),
    "one\ntwo\n\n\nthree",
    "rendered gaps match the plain part",
  );
});

test("send enable predicate: recipient plus real content", async () => {
  const { editorCanSend } = await import("./editorSettings.ts");
  const { composerHasToRecipient, composerSendBlockReason } = await import("./sendFixes.ts");
  const ready = (to: string[], html: string, attachments = 0) =>
    composerSendBlockReason({
      hasTo: composerHasToRecipient({ to, cc: [], bcc: [] }),
      hasBody: editorCanSend(html, attachments),
      oversized: false,
    }) === null;
  assert.equal(ready(["ada@example.com"], "<div>hello</div>"), true);
  assert.equal(ready([], "<div>hello</div>"), false, "recipient removed disables");
  assert.equal(ready(["ada@example.com"], ""), false, "body cleared disables");
  assert.equal(ready(["ada@example.com"], "<div>   </div><div><br></div>"), false, "whitespace-only is empty");
  assert.equal(ready(["ada@example.com"], "", 1), true, "attachment-only enables");
  assert.equal(ready([], "", 1), false, "attachment without recipient stays disabled");
  assert.equal(ready(["ada@example.com"], "<blockquote>quoted</blockquote>"), true, "quoted content counts, as before");
});
