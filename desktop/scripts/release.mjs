import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const version = require(path.join(desktopRoot, "package.json")).version;
const tag = process.env.GITHUB_REF_NAME ?? "";

if (tag.startsWith("v") && tag.slice(1) !== version) {
  console.error(`Tag ${tag} does not match desktop/package.json version ${version}.`);
  process.exit(1);
}

const built = spawnSync("npm", ["run", "build"], { cwd: desktopRoot, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

const { writeReleaseBundle } = await import(pathToFileURL(path.join(desktopRoot, "electron-dist/bundledConfig.js")).href);
const bundled = writeReleaseBundle(desktopRoot, process.env);
if (!bundled.ok) {
  console.error(bundled.error);
  process.exit(1);
}

// Upload happens once in the release workflow. electron-builder's own publish
// races when both Mac architectures finish and creates two draft releases.
const packaged = spawnSync(
  path.join(desktopRoot, "node_modules", ".bin", "electron-builder"),
  ["--mac", "--publish", "never", "--config", "packaging/electron-builder.config.cjs"],
  { cwd: desktopRoot, stdio: "inherit" },
);
process.exit(packaged.status ?? 1);
