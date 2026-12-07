import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeFileAtomic } from "./atomicFile.js";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "z8l-atomic-"));
}

test("replaces the file whole and leaves no temp file behind", () => {
  const dir = tempDir();
  const file = path.join(dir, "prefs.json");
  writeFileAtomic(file, '{"appIcon":"dark"}');
  writeFileAtomic(file, '{"appIcon":"clear"}');
  assert.equal(fs.readFileSync(file, "utf8"), '{"appIcon":"clear"}');
  assert.deepEqual(fs.readdirSync(dir), ["prefs.json"]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("a failed write keeps the old file and cleans up", () => {
  const dir = tempDir();
  const file = path.join(dir, "prefs.json");
  writeFileAtomic(file, '{"appIcon":"dark"}');
  // A directory where the target should go makes the rename fail after the temp file was written.
  const blocked = path.join(dir, "blocked");
  fs.mkdirSync(path.join(blocked, "inner"), { recursive: true });
  assert.throws(() => writeFileAtomic(blocked, "x"));
  assert.equal(fs.readFileSync(file, "utf8"), '{"appIcon":"dark"}');
  assert.deepEqual(fs.readdirSync(dir).sort(), ["blocked", "prefs.json"]);
});

test("every read between writes parses (no truncated gap)", () => {
  const dir = tempDir();
  const file = path.join(dir, "prefs.json");
  writeFileAtomic(file, JSON.stringify({ appIcon: "dark", pad: "x".repeat(200_000) }));
  for (let i = 0; i < 200; i += 1) {
    writeFileAtomic(file, JSON.stringify({ appIcon: i % 2 ? "dark" : "clear", pad: "x".repeat(200_000) }));
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { appIcon: string };
    assert.ok(parsed.appIcon === "dark" || parsed.appIcon === "clear");
  }
});
