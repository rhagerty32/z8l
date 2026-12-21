import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileLogger } from "./appLog.js";

test("file logger appends timestamped lines and rotates by size", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-log-"));
  try {
    const logger = createFileLogger(dir, 200);
    logger.write("log", ["[z8l] hello", 42]);
    const first = fs.readFileSync(logger.file, "utf8");
    assert.match(first, /\[log\] \[z8l\] hello 42/);
    for (let i = 0; i < 20; i += 1) logger.write("warn", [`line ${i} ${"x".repeat(40)}`]);
    assert.ok(fs.existsSync(`${logger.file}.1`), "rotated file exists");
    assert.ok(fs.statSync(logger.file).size <= 400, "current log stays bounded");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
