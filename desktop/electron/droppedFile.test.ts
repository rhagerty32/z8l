import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DROPPED_FILE_MAX_BYTES, readDroppedFile } from "./droppedFile.js";

test("a dropped file is read from disk, and a folder is refused", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-drop-"));
  const file = path.join(root, "notes.txt");
  fs.writeFileSync(file, "hi");
  const folder = path.join(root, "Photos");
  fs.mkdirSync(folder);
  const read = await readDroppedFile(file);
  assert.equal(read.ok, true);
  if (read.ok) {
    assert.equal(read.name, "notes.txt");
    assert.equal(read.byteCount, 2);
    assert.equal(read.mimeType, "text/plain");
    assert.match(read.dataURL, /^data:text\/plain;base64,/);
  }
  assert.deepEqual(await readDroppedFile(folder), { ok: false, reason: "folder" });
  assert.deepEqual(await readDroppedFile(""), { ok: false, reason: "missing" });
  assert.deepEqual(await readDroppedFile(path.join(root, "gone.txt")), { ok: false, reason: "missing" });
  assert.ok(DROPPED_FILE_MAX_BYTES > 25 * 1024 * 1024);
});
