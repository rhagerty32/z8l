import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pidsForElectronBinary } from "./electronBin.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binary = path.join(root, ".cache/z8l.app/Contents/MacOS/Electron");

test("dev Electron PIDs come from the executable path, not argv", { skip: process.platform !== "darwin" }, () => {
  if (!fs.existsSync(binary)) return;
  const pids = pidsForElectronBinary(binary);
  const listed = spawnSync("/usr/sbin/lsof", ["-a", "-d", "txt", "-t", binary], { encoding: "utf8" });
  const expected = [...new Set((listed.stdout || "").trim().split(/\s+/).map(Number).filter((pid) => pid > 1))];
  assert.deepEqual(pids, expected);
});

test("the installed z8l.app is a different executable from the dev copy", { skip: process.platform !== "darwin" }, () => {
  const installed = "/Applications/z8l.app/Contents/MacOS/z8l";
  if (!fs.existsSync(installed) || !fs.existsSync(binary)) return;
  const devPids = new Set(pidsForElectronBinary(binary));
  for (const pid of pidsForElectronBinary(installed)) {
    assert.equal(devPids.has(pid), false);
  }
});
