import assert from "node:assert/strict";
import test from "node:test";
import { clipboardOffersFile, filesFromClipboard, isPlainPaste, plainToHtml, sanitizePastedHtml } from "./composerPaste.ts";

test("plain paste keeps line breaks and escapes markup", () => {
  assert.equal(plainToHtml("a & b\nc <d>"), "a &amp; b<br>c &lt;d&gt;");
});

test("shift plus command is a plain paste", () => {
  assert.equal(isPlainPaste({ metaKey: true, ctrlKey: false, shiftKey: true }), true);
  assert.equal(isPlainPaste({ metaKey: true, ctrlKey: false, shiftKey: false }), false);
  assert.equal(isPlainPaste({ metaKey: false, ctrlKey: true, shiftKey: true }), true);
});

test("a file or image clipboard is treated as a file paste", () => {
  assert.equal(clipboardOffersFile({ types: ["text/plain"], files: [] }), false);
  assert.equal(clipboardOffersFile({ types: ["Files", "text/plain"], files: [] }), true);
  assert.equal(clipboardOffersFile({ types: ["image/png"], files: [] }), true);
});

test("clipboard files come from the file list or file items", () => {
  const png = { name: "shot.png" } as File;
  assert.deepEqual(filesFromClipboard({ files: [png], items: [] }), [png]);
  const pdf = { name: "note.pdf" } as File;
  assert.deepEqual(
    filesFromClipboard({
      files: [],
      items: [{ kind: "string", getAsFile: () => null }, { kind: "file", getAsFile: () => pdf }],
    }),
    [pdf],
  );
});

test("formatted paste keeps structure and drops scripts", { skip: typeof DOMParser === "undefined" }, () => {
  const html = sanitizePastedHtml(
    `<p>Hi <b>there</b><script>alert(1)</script></p>` +
      `<img src="javascript:alert(1)">` +
      `<img src="data:image/png;base64,aaa" alt="shot">` +
      `<a href="https://example.com" onclick="x">link</a>` +
      `<span style="color: rgb(1, 2, 3); font-family: Calibri">ink</span>`,
  );
  assert.match(html, /<b>there<\/b>/);
  assert.match(html, /data:image\/png/);
  assert.match(html, /href="https:\/\/example.com"/);
  assert.match(html, /color: rgb\(1, 2, 3\)/);
  assert.doesNotMatch(html, /script|onclick|javascript|Calibri/i);
});
