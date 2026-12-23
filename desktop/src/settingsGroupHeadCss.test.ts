import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function bodiesFor(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out.join(";");
}

test("a settings group head draws one divider, and the next well does not draw a second", () => {
  assert.match(bodiesFor(".settings-group-head::after"), /height:\s*1px/);
  assert.match(bodiesFor(".settings-group-head + .general-settings-well"), /border-top:\s*0/);
  assert.match(bodiesFor(".settings-group-head + .appearance-settings-well"), /border-top:\s*0/);
});
