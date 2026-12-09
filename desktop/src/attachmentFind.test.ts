import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { clearFind, pageHits, paintFind } from "./attachmentFind.ts";

test("page hits are case-insensitive and counted per page", () => {
  const hits = pageHits(["No match", "Annual Report and annual report", "See the report"], "report");
  assert.deepEqual(hits, [
    { page: 2, occurrence: 0 },
    { page: 2, occurrence: 1 },
    { page: 3, occurrence: 0 },
  ]);
  assert.deepEqual(pageHits(["Hello"], "   "), []);
});

test("find highlights a phrase split across elements and marks the current hit", () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `<div id="doc"><span>annual </span><span>report</span><p>The annual report is signed.</p></div>`;
  const root = doc.getElementById("doc")!;
  assert.equal(paintFind(root, "annual report", 1), 2);
  const marks = root.querySelectorAll("mark.attach-find-hit");
  assert.equal(marks.length, 3);
  assert.equal(root.textContent, "annual reportThe annual report is signed.");
  const current = root.querySelectorAll("mark.attach-find-hit.is-current");
  assert.equal(current.length, 1);
  assert.equal(current[0]!.textContent, "annual report");
  clearFind(root);
  assert.equal(root.querySelectorAll("mark").length, 0);
  assert.equal(root.textContent, "annual reportThe annual report is signed.");
});

test("an empty query clears highlights", () => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  doc.body.innerHTML = `<pre>alpha beta alpha</pre>`;
  const pre = doc.querySelector("pre")!;
  assert.equal(paintFind(pre, "alpha", 0), 2);
  assert.equal(paintFind(pre, "  ", 0), 0);
  assert.equal(pre.textContent, "alpha beta alpha");
});
