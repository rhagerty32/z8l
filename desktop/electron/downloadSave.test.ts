import assert from "node:assert/strict";
import test from "node:test";
import { isSilentDownloadURL, resolveDownloadDir, safeDownloadName, uniqueSavePath } from "./downloadSave.js";

test("only attachment urls skip the save dialog", () => {
  assert.equal(isSilentDownloadURL("data:application/pdf;base64,abc"), true);
  assert.equal(isSilentDownloadURL("blob:http://localhost/id"), true);
  assert.equal(isSilentDownloadURL("z8l-blob://file"), true);
  assert.equal(isSilentDownloadURL("https://github.com/z8l.zip"), false);
});

test("the attachment name is kept and path pieces are dropped", () => {
  assert.equal(safeDownloadName("Hyas-camera-layout.pdf"), "Hyas-camera-layout.pdf");
  assert.equal(safeDownloadName("../secret/Hyas-camera-layout.pdf"), "Hyas-camera-layout.pdf");
  assert.equal(safeDownloadName("   "), "download");
});

test("a missing custom folder falls back to Downloads", () => {
  const downloads = "/Users/ryan/Downloads";
  assert.equal(resolveDownloadDir("/Users/ryan/Desktop", downloads, (p) => p === "/Users/ryan/Desktop"), "/Users/ryan/Desktop");
  assert.equal(resolveDownloadDir("/gone", downloads, () => false), downloads);
  assert.equal(resolveDownloadDir(null, downloads, () => false), downloads);
});

test("a name already in the folder gets a number", () => {
  const taken = new Set(["/Users/ryan/Downloads/Hyas-camera-layout.pdf"]);
  assert.equal(
    uniqueSavePath("/Users/ryan/Downloads", "Hyas-camera-layout.pdf", (p) => taken.has(p)),
    "/Users/ryan/Downloads/Hyas-camera-layout (1).pdf",
  );
  assert.equal(
    uniqueSavePath("/Users/ryan/Downloads", "notes.txt", () => false),
    "/Users/ryan/Downloads/notes.txt",
  );
});
