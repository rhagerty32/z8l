import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "helpers", "AppIcon.swift");
const out = path.join(root, "helpers", "libz8l_app_icon.dylib");

if (process.platform !== "darwin") {
  console.log("[z8l] app icon helper skipped (not macOS)");
  process.exit(0);
}

fs.mkdirSync(path.dirname(out), { recursive: true });
const compiled = spawnSync(
  "swiftc",
  ["-emit-library", "-parse-as-library", "-module-name", "Z8LAppIcon", "-O", "-framework", "AppKit", src, "-o", out],
  { cwd: root, encoding: "utf8" },
);
if (compiled.status !== 0) {
  const detail = (compiled.stderr || compiled.stdout || "swiftc failed").trim();
  console.warn(`[z8l] app icon helper not compiled:\n${detail}`);
  process.exit(0);
}
const signed = spawnSync("codesign", ["--force", "--sign", "-", "--timestamp=none", out], { encoding: "utf8" });
if (signed.status !== 0) {
  console.warn(`[z8l] app icon codesign failed: ${(signed.stderr || signed.stdout || "").trim()}`);
}
console.log(`[z8l] compiled ${path.relative(root, out)}`);
