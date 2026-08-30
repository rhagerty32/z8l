import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "helpers", "SnoozeNotify.swift");
const out = path.join(root, "helpers", "libz8l_snooze_notify.dylib");

if (process.platform !== "darwin") {
  console.log("[z8l] snooze notify helper skipped (not macOS)");
  process.exit(0);
}

fs.mkdirSync(path.dirname(out), { recursive: true });

const result = spawnSync(
  "swiftc",
  [
    "-emit-library",
    "-parse-as-library",
    "-module-name",
    "Z8LSnoozeNotify",
    "-O",
    "-framework",
    "Foundation",
    "-framework",
    "UserNotifications",
    src,
    "-o",
    out,
  ],
  { cwd: root, encoding: "utf8" },
);

if (result.status !== 0) {
  const detail = (result.stderr || result.stdout || "swiftc failed").trim();
  console.warn(`[z8l] snooze notify helper not compiled:\n${detail}`);
  process.exit(0);
}

const signed = spawnSync("codesign", ["--force", "--sign", "-", "--timestamp=none", out], {
  encoding: "utf8",
});
if (signed.status !== 0) {
  console.warn(`[z8l] snooze notify codesign failed: ${(signed.stderr || signed.stdout || "").trim()}`);
}

console.log(`[z8l] compiled ${path.relative(root, out)}`);
