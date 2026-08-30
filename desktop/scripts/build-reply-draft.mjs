import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "helpers", "ReplyDraftCLI.swift");
const outDir = path.join(root, "helpers");
const out = path.join(outDir, "z8l-reply-draft");

fs.mkdirSync(outDir, { recursive: true });

const result = spawnSync("swiftc", ["-parse-as-library", "-O", src, "-o", out], {
  cwd: root,
  encoding: "utf8",
});

if (result.status !== 0) {
  const detail = (result.stderr || result.stdout || "swiftc failed").trim();
  console.warn(`[z8l] Apple Intelligence helper not compiled:\n${detail}`);
  process.exit(0);
}

console.log(`[z8l] compiled ${path.relative(root, out)}`);
