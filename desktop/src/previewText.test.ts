import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import {
  backdropClickCloses,
  cleanCopiedPdfText,
  decodeTextPreview,
  isTextPreviewable,
  selectDocumentText,
  textLayerScale,
} from "./previewText.ts";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

test("text-like files get a plain-text preview; HTML, Office and binaries don't", () => {
  assert.equal(isTextPreviewable("notes.txt", null), true);
  assert.equal(isTextPreviewable("README.md", null), true);
  assert.equal(isTextPreviewable("1099-NEC-summary-2026.csv", null), true);
  assert.equal(isTextPreviewable("data.JSON", null), true);
  assert.equal(isTextPreviewable("main.tsx", null), true);
  assert.equal(isTextPreviewable("blob", "text/plain"), true);
  assert.equal(isTextPreviewable("blob", "application/json"), true);
  assert.equal(isTextPreviewable("page.html", "text/html"), false);
  assert.equal(isTextPreviewable("page.html", null), false);
  assert.equal(isTextPreviewable("Lease.docx", null), false);
  assert.equal(isTextPreviewable("scan.pdf", "application/pdf"), false);
  assert.equal(isTextPreviewable("photo.png", "image/png"), false);
});

test("decodes UTF-8 data URLs, drops a BOM, and caps very long text", () => {
  assert.deepEqual(decodeTextPreview(`data:text/plain;base64,${b64("\ufeffhéllo, wörld")}`), { text: "héllo, wörld", truncated: false });
  assert.deepEqual(decodeTextPreview(`data:text/csv,${encodeURIComponent("a,b\n1,2")}`), { text: "a,b\n1,2", truncated: false });
  assert.deepEqual(decodeTextPreview(`data:text/plain;base64,${b64("abcdef")}`, 3), { text: "abc", truncated: true });
});

test("refuses binary bytes and non-data sources", () => {
  const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x01]).toString("base64");
  assert.equal(decodeTextPreview(`data:application/octet-stream;base64,${bin}`), null);
  assert.equal(decodeTextPreview("file:///tmp/x.txt"), null);
  assert.equal(decodeTextPreview("data:text/plain;base64,%%%not-base64"), null);
});

test("text layer scale maps PDF points onto the laid-out page width", () => {
  // US Letter, 612 pt wide, drawn at its real size: 816 CSS px.
  assert.equal(textLayerScale(816, 612), 816 / 612);
  // Squeezed into a narrower modal.
  assert.equal(textLayerScale(600, 612), 600 / 612);
  // Nonsense input falls back to 1 rather than NaN.
  assert.equal(textLayerScale(0, 612), 1);
  assert.equal(textLayerScale(600, 0), 1);
  assert.equal(textLayerScale(Number.NaN, 612), 1);
});

test("a drag-select that ends on the backdrop doesn't close the viewer", () => {
  assert.equal(backdropClickCloses(true, true), true);
  assert.equal(backdropClickCloses(false, true), false);
  assert.equal(backdropClickCloses(true, false), false);
});

test("copied PDF text drops NULs, then runs the given normalizer", () => {
  assert.equal(cleanCopiedPdfText("o\u0000ffice x\u00b2"), "office x\u00b2");
  assert.equal(cleanCopiedPdfText("\ufb01le\u0000", (t) => t.replace("\ufb01", "fi")), "file");
});

test("select all covers every page's text layer and nothing outside the document", () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `
    <div class="app">Inbox row that must not be selected</div>
    <div class="attach-preview-card">
      <header>Spot-Lease.pdf</header>
      <div class="attach-preview-pages">
        <div class="attach-pdf-page"><img alt=""><div class="textLayer"><span>Page one text</span><br><span>more</span></div></div>
        <div class="attach-pdf-page"><img alt=""><div class="textLayer"><span>Page two text</span><div class="endOfContent"></div></div></div>
      </div>
      <footer>Download</footer>
    </div>`;
  const pages = doc.querySelector<HTMLElement>(".attach-preview-pages")!;
  selectDocumentText(pages);
  const range = doc.getSelection()!.getRangeAt(0);
  const layers = doc.querySelectorAll(".textLayer");
  assert.equal(range.startContainer, layers[0]);
  assert.equal(range.startOffset, 0);
  assert.equal(range.endContainer, layers[1]);
  assert.equal(range.endOffset, layers[1]!.childNodes.length);
  assert.equal(range.intersectsNode(doc.querySelector(".app")!), false);
  assert.equal(range.intersectsNode(doc.querySelector("header")!), false);
  assert.equal(range.intersectsNode(doc.querySelector("footer")!), false);
  const text = range.toString();
  assert.match(text, /Page one text/);
  assert.match(text, /Page two text/);
});

test("select all in a plain-text preview selects just that text", () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `<p>outside</p><pre class="attach-preview-text">a,b\n1,2</pre>`;
  const pre = doc.querySelector<HTMLElement>("pre")!;
  selectDocumentText(pre);
  assert.equal(doc.getSelection()!.toString(), "a,b\n1,2");
});

test("the text-layer CSS matches the installed pdf.js, so spans stay aligned after an upgrade", () => {
  const ours = fs.readFileSync(new URL("./pdfTextLayer.css", import.meta.url), "utf8");
  const upstream = fs.readFileSync(new URL("../node_modules/pdfjs-dist/web/pdf_viewer.css", import.meta.url), "utf8");
  const block = (css: string) => {
    const start = css.indexOf("\n.textLayer {");
    assert.ok(start >= 0, "no .textLayer block");
    const end = css.indexOf("\n.textLayerImages", start);
    const fromOurs = end < 0 ? css.indexOf("\n/* z8l:", start) : end;
    return css.slice(start, fromOurs).trim();
  };
  assert.equal(block(ours), block(upstream), "Re-copy the .textLayer rules from pdfjs-dist/web/pdf_viewer.css into src/pdfTextLayer.css");
});
