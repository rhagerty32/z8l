import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "helpers", "speech-cli", "Sources", "z8l-speech", "SpeechCLI.swift");
const packageDir = path.join(root, "helpers", "speech-cli");
const out = path.join(root, "helpers", "z8l-speech");

function warnAndSkip(detail) {
  console.warn(`[z8l] dictation helper not compiled:\n${detail}`);
  process.exit(0);
}

function signBinary() {
  const signed = spawnSync("codesign", ["--force", "--sign", "-", "--timestamp=none", out], {
    encoding: "utf8",
  });
  if (signed.status !== 0) {
    console.warn(`[z8l] speech helper codesign failed: ${(signed.stderr || signed.stdout || "").trim()}`);
  }
}

function copyBinary(from) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(from, out);
  fs.chmodSync(out, 0o755);
  signBinary();
}

function findBuiltBinary() {
  const candidates = [
    path.join(packageDir, ".build", "release", "z8l-speech"),
    path.join(packageDir, ".build", "arm64-apple-macosx", "release", "z8l-speech"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? "";
}

if (process.platform === "darwin") {
  const packaged = spawnSync(
    "swift",
    ["build", "-c", "release", "--package-path", packageDir, "--product", "z8l-speech"],
    { cwd: root, encoding: "utf8" },
  );
  if (packaged.status === 0) {
    const built = findBuiltBinary();
    if (built) {
      copyBinary(built);
      console.log(`[z8l] compiled ${path.relative(root, out)} with Parakeet`);
      process.exit(0);
    }
  }
  const detail = (packaged.stderr || packaged.stdout || "swift build failed").trim();
  console.warn(`[z8l] Parakeet helper build failed, compiling Apple Speech only:\n${detail}`);
}

const result = spawnSync(
  "swiftc",
  ["-parse-as-library", "-O", "-target", "arm64-apple-macos26.0", "-framework", "Speech", "-framework", "AVFAudio", src, "-o", out],
  { cwd: root, encoding: "utf8" },
);

if (result.status !== 0) {
  warnAndSkip((result.stderr || result.stdout || "swiftc failed").trim());
}

signBinary();
console.log(`[z8l] compiled ${path.relative(root, out)}`);
