import assert from "node:assert/strict";
import test from "node:test";
import { thumbKind, wantsThumbDownload } from "./attachmentThumb.ts";

const file = (filename: string, over: { kind?: "image" | "file"; mimeType?: string; byteCount?: number } = {}) => ({
  filename,
  kind: over.kind ?? "file",
  mimeType: over.mimeType,
  byteCount: over.byteCount ?? 20_000,
});

test("thumbnails treat png, jpeg and octet-stream images as pictures", () => {
  assert.equal(thumbKind(file("image.png")), "image");
  assert.equal(thumbKind(file("IMG_9882.JPEG")), "image");
  assert.equal(thumbKind(file("shot", { kind: "image", mimeType: "image/png" })), "image");
  assert.equal(thumbKind(file("scan.bin", { mimeType: "application/octet-stream" })), null);
  assert.equal(thumbKind(file("photo.heic", { mimeType: "image/heic" })), null);
});

test("thumbnails treat spreadsheets and pdfs as previews, not zip or a type badge", () => {
  assert.equal(thumbKind(file("Rates.xlsx")), "sheet");
  assert.equal(thumbKind(file("Rates.XLSX", { mimeType: "application/zip" })), "sheet");
  assert.equal(thumbKind(file("book.xls")), "sheet");
  assert.equal(thumbKind(file("export.csv", { mimeType: "text/csv" })), "sheet");
  assert.equal(thumbKind(file("Fees.pdf")), "pdf");
  assert.equal(thumbKind(file("notes.docx")), null);
  assert.equal(wantsThumbDownload(file("Rates.xlsx", { byteCount: 21_000_000 })), false);
  assert.equal(wantsThumbDownload(file("image.png", { byteCount: 2_500_000 })), true);
});

test("thumbnails treat playable videos as posters", () => {
  assert.equal(thumbKind(file("clip.mp4")), "video");
  assert.equal(thumbKind(file("phone.MOV", { mimeType: "application/octet-stream" })), "video");
  assert.equal(thumbKind(file("clip", { mimeType: "video/webm" })), "video");
  assert.equal(wantsThumbDownload(file("clip.mp4", { byteCount: 2_500_000 })), true);
});
