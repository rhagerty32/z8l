// Fails when the production renderer build outgrows bundle-budget.json.
// Run after `npm run build` (vite writes dist/). Prints a size table either way.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const budget = JSON.parse(fs.readFileSync(path.join(root, "bundle-budget.json"), "utf8"));

const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const entry = /<script[^>]*type="module"[^>]*src="\.\/([^"]+)"/.exec(html)?.[1];
if (!entry) {
  console.error("check-bundle-size: no module script found in dist/index.html. Did the build run?");
  process.exit(2);
}

const kb = (bytes) => bytes / 1000;
const fileBytes = (rel) => fs.readFileSync(path.join(dist, rel));
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );

const files = walk(dist);
const main = fileBytes(entry);
const css = files.filter((f) => f.endsWith(".css")).reduce((n, f) => n + fs.statSync(f).size, 0);
const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
const js = files.filter((f) => f.endsWith(".js"));
const lazyJs = js.filter((f) => path.relative(dist, f) !== entry).reduce((n, f) => n + fs.statSync(f).size, 0);

const rows = [
  ["main renderer chunk (JS)", kb(main.length), budget.mainJsKB],
  ["main renderer chunk (gzip)", kb(zlib.gzipSync(main).length), budget.mainJsGzipKB],
  ["CSS", kb(css), budget.cssKB],
  ["everything in dist/", kb(total), budget.totalDistKB],
];

let failed = false;
console.log(`entry: ${entry}   lazy JS chunks: ${js.length - 1} (${kb(lazyJs).toFixed(1)} KB)`);
for (const [label, size, limit] of rows) {
  const over = size > limit;
  failed ||= over;
  console.log(`${over ? "FAIL" : "ok  "}  ${label.padEnd(28)} ${size.toFixed(1).padStart(8)} KB   limit ${limit} KB`);
}
if (failed) {
  console.error("\nBundle budget exceeded. Split the new code with lazyView(), or raise bundle-budget.json with a reason.");
  process.exit(1);
}
