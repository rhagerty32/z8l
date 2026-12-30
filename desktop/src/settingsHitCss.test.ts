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

test("settings search hits use a padded wash, not a curved left bar", () => {
  const hit = bodiesFor(".is-settings-hit");
  assert.match(hit, /border-radius:\s*10px/);
  assert.match(hit, /background:\s*color-mix\(in srgb,\s*var\(--selected\)/);
  assert.match(hit, /box-shadow:\s*inset\s+0\s+0\s+0\s+1px/);
  assert.doesNotMatch(hit, /inset\s+3px\s+0\s+0/);
  assert.doesNotMatch(hit, /box-shadow:\s*inset\s+3px/);

  const well = bodiesFor(".general-settings-well.is-settings-hit");
  assert.match(well, /margin-inline:\s*-12px/);
  assert.match(well, /padding-inline:\s*12px/);

  const first = bodiesFor(".settings-body > .general-settings-well:first-child.is-settings-hit");
  assert.match(first, /margin-block-start:\s*-8px/);
  assert.match(first, /padding-block-start:\s*12px/);

  assert.match(bodiesFor("[data-settings-find]"), /transition:/);
  assert.match(bodiesFor(".general-list-row.is-settings-hit"), /border-radius:\s*0/);
});
