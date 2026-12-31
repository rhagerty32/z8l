import assert from "node:assert/strict";
import test from "node:test";
import { DRIVE_FILE_LIMIT, attachOrDrive, driveFileIdFromUrl, driveFileIds, driveReaders, dropSide } from "./driveDrop.ts";

test("the left half attaches and the right half uploads", () => {
  assert.equal(dropSide(10, 0, 100), "attach");
  assert.equal(dropSide(50, 0, 100), "drive");
  assert.equal(dropSide(49, 0, 100), "attach");
});

test("a file over 20 MB uploads even on the attach side", () => {
  assert.equal(DRIVE_FILE_LIMIT, 20 * 1024 * 1024);
  assert.equal(attachOrDrive(DRIVE_FILE_LIMIT, "attach"), "attach");
  assert.equal(attachOrDrive(DRIVE_FILE_LIMIT + 1, "attach"), "drive");
  assert.equal(attachOrDrive(100, "drive"), "drive");
});

test("Drive readers are To and Cc, without duplicates or Bcc", () => {
  assert.deepEqual(driveReaders(["Ada@Example.com", "ada@example.com"], ["bea@example.com", "not-an-email"]), [
    "ada@example.com",
    "bea@example.com",
  ]);
});

test("a Drive link in the draft yields its file id", () => {
  const html = `<p><a href="https://drive.google.com/file/d/abc_123-XYZ/view">clip.mp4</a></p><p><a href="https://drive.google.com/file/d/abc_123-XYZ/view">clip.mp4</a></p>`;
  assert.deepEqual(driveFileIds(html), ["abc_123-XYZ"]);
  assert.equal(driveFileIdFromUrl("https://drive.google.com/file/d/abc_123-XYZ/view"), "abc_123-XYZ");
  assert.equal(driveFileIdFromUrl("https://example.com/file"), null);
});

test("picked Drive links stay out of the uploaded-file reader sync", () => {
  const html =
    `<a href="https://drive.google.com/file/d/uploaded1/view">clip.mp4</a>` +
    `<a href="https://drive.google.com/file/d/picked1/view" data-z8l-drive-picked="1">Brief</a>`;
  assert.deepEqual(driveFileIds(html), ["uploaded1"]);
});
