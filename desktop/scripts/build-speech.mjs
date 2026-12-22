import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "helpers", "SpeechCLI.swift");
const out = path.join(root, "helpers", "z8l-speech");

const result = spawnSync(
  "swiftc",
  ["-parse-as-library", "-O", "-target", "arm64-apple-macos26.0", "-framework", "Speech", "-framework", "AVFAudio", src, "-o", out],
  { cwd: root, encoding: "utf8" },
);

if (result.status !== 0) {
  const detail = (result.stderr || result.stdout || "swiftc failed").trim();
  console.warn(`[z8l] dictation helper not compiled:\n${detail}`);
  process.exit(0);
}

console.log(`[z8l] compiled ${path.relative(root, out)}`);
