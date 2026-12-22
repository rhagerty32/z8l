import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// plist 5 is ESM-only and has named exports. electron-builder, @electron/osx-sign,
// and @electron/universal still do `import plist from "plist"` and then call
// plist.parse / plist.build. Keep the patched 5.x package, and add a default export.
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plistDir = path.join(desktopRoot, "node_modules", "plist");
const pkgPath = path.join(plistDir, "package.json");

if (!fs.existsSync(pkgPath)) {
  process.exit(0);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const major = Number.parseInt(String(pkg.version).split(".")[0] ?? "", 10);
if (!Number.isFinite(major) || major < 5) {
  process.exit(0);
}

const compatName = "compat-default.js";
const compatPath = path.join(plistDir, compatName);
fs.writeFileSync(
  compatPath,
  `import * as plist from "./dist/index.js";
export const parse = plist.parse;
export const parseOpenStep = plist.parseOpenStep;
export const parseBinary = plist.parseBinary;
export const build = plist.build;
export const buildBinary = plist.buildBinary;
export default plist;
`,
);

pkg.main = `./${compatName}`;
pkg.exports = {
  ".": {
    types: "./dist/index.d.ts",
    import: `./${compatName}`,
    default: `./${compatName}`,
  },
};
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
