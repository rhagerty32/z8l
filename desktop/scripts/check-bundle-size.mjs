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

// Chunks parsed at startup. The entry is a tiny boot shell: the real app chunk is
// reached through a dynamic import in the entry, and Vite lists the chunks it
// preloads for that import as <link rel="modulepreload"> in index.html. Seeding
// only the entry's static imports reported ~5 KB eager while startup actually
// parsed ~2 MB, so seed all three: entry, modulepreload links, and the entry's
// dynamic imports — then take the static-import closure of each. Dynamic
// imports deeper than the entry stay lazy (that is the code split working).
const resolveRel = (fromRel, spec) =>
  spec.startsWith("./") || spec.startsWith("../")
    ? path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec))
    : path.posix.normalize(spec.replace(/^\.\//, ""));

const staticClosure = (seeds) => {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel) || !rel.endsWith(".js")) return;
    seen.add(rel);
    let code;
    try {
      code = fs.readFileSync(path.join(dist, rel), "utf8");
    } catch {
      seen.delete(rel);
      return;
    }
    for (const match of code.matchAll(/(?:from|import)\s*["'](\.[^"']+\.js)["']/g)) {
      visit(resolveRel(rel, match[1]));
    }
  };
  for (const seed of seeds) visit(seed);
  return seen;
};

const preloads = [...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\.\/([^"]+)"/g)].map((m) => m[1]);
const entryCode = fs.readFileSync(path.join(dist, entry), "utf8");
// Rolldown emits dynamic imports with backticks: import(`./main-*.js`).
const entryDynamic = [...entryCode.matchAll(/import\(\s*["'`](\.[^"'`]+\.js)["'`]\s*\)/g)].map((m) =>
  resolveRel(entry, m[1]),
);
const eager = staticClosure([entry, ...preloads, ...entryDynamic]);

const files = walk(dist);
const main = fileBytes(entry);
const css = files.filter((f) => f.endsWith(".css")).reduce((n, f) => n + fs.statSync(f).size, 0);
const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
const js = files.filter((f) => f.endsWith(".js"));
const eagerJs = [...eager].reduce((n, rel) => n + fs.statSync(path.join(dist, rel)).size, 0);
const lazyJs = js.filter((f) => !eager.has(path.relative(dist, f).split(path.sep).join("/"))).reduce((n, f) => n + fs.statSync(f).size, 0);

const rows = [
  ["main renderer chunk (JS)", kb(main.length), budget.mainJsKB],
  ["main renderer chunk (gzip)", kb(zlib.gzipSync(main).length), budget.mainJsGzipKB],
  ["JS parsed at startup (all)", kb(eagerJs), budget.eagerJsKB],
  ["CSS", kb(css), budget.cssKB],
  ["everything in dist/", kb(total), budget.totalDistKB],
];

let failed = false;
console.log(`entry: ${entry}   startup chunks: ${eager.size}   lazy chunks: ${js.length - eager.size} (${kb(lazyJs).toFixed(1)} KB)`);
for (const [label, size, limit] of rows) {
  const over = size > limit;
  failed ||= over;
  console.log(`${over ? "FAIL" : "ok  "}  ${label.padEnd(28)} ${size.toFixed(1).padStart(8)} KB   limit ${limit} KB`);
}
if (failed) {
  console.error("\nBundle budget exceeded. Split the new code with lazyView(), or raise bundle-budget.json with a reason.");
  process.exit(1);
}
