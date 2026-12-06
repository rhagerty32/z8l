import assert from "node:assert/strict";
import test from "node:test";
import { filePathsFromUriList, mimeFromFilename } from "./clipboardFiles.js";

test("file urls on the clipboard become local paths", () => {
  assert.deepEqual(
    filePathsFromUriList("file:///Users/ryan/Shot%20A.png\nfile:///Users/ryan/notes.pdf\nhttps://example.com"),
    ["/Users/ryan/Shot A.png", "/Users/ryan/notes.pdf"],
  );
  assert.deepEqual(filePathsFromUriList("file:///Users/ryan/a.png\nfile:///Users/ryan/a.png"), ["/Users/ryan/a.png"]);
});

test("pasted filenames keep a useful type", () => {
  assert.equal(mimeFromFilename("shot.PNG"), "image/png");
  assert.equal(mimeFromFilename("notes.pdf"), "application/pdf");
  assert.equal(mimeFromFilename("archive"), "application/octet-stream");
});
