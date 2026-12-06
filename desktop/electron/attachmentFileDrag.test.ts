import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AttachmentFileDragStore, attachmentDownloadName, decodeAttachmentDataURL, fileDragExtension } from "./attachmentFileDrag.js";

test("drag icons follow the file extension", () => {
  assert.equal(fileDragExtension("Brief.PDF"), "pdf");
  assert.equal(fileDragExtension("folder/shot.JPEG"), "jpeg");
  assert.equal(fileDragExtension("notes"), "");
  assert.equal(fileDragExtension("weird.not an ext"), "");
});

test("download names keep the attachment title", () => {
  assert.equal(attachmentDownloadName("Brief.pdf"), "Brief.pdf");
  assert.equal(attachmentDownloadName("folder/My File.pdf"), "My File.pdf");
  assert.equal(attachmentDownloadName(".."), "attachment");
  assert.equal(attachmentDownloadName("  "), "attachment");
});

test("a drag file stays in temp under the original name until it is discarded", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-file-drag-"));
  const store = new AttachmentFileDragStore(path.join(root, "tmp"));
  const bytes = decodeAttachmentDataURL("data:application/pdf;base64,JVBERg==");
  assert.ok(bytes);
  assert.equal(store.stage("file-1", "Brief.pdf", bytes), true);
  const file = store.path("file-1");
  assert.equal(file, path.join(root, "tmp", "file-1", "Brief.pdf"));
  assert.equal(fs.readFileSync(file!).toString(), bytes.toString());
  assert.equal(store.path("file-1"), file);
  store.discard("file-1");
  assert.equal(store.path("file-1"), null);
  assert.equal(fs.existsSync(path.join(root, "tmp", "file-1")), false);
  store.stage("file-2", "Other.pdf", bytes);
  store.clear();
  assert.equal(fs.existsSync(path.join(root, "tmp")), false);
});
