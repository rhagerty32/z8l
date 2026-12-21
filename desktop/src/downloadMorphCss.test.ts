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

test("every preview-card download state is a 28px square matching the Drive icon", () => {
  const body = bodiesFor(".ghost-chip.dl-morph.is-icon-btn");
  assert.match(body, /width:\s*28px/);
  assert.match(body, /min-width:\s*28px/);
  assert.match(body, /max-width:\s*28px/);
  assert.match(body, /height:\s*28px/);
  assert.match(body, /padding:\s*0/);
  assert.match(body, /overflow:\s*hidden/);
  assert.match(body, /flex:\s*none/);
  assert.match(bodiesFor(".attach-tile-action.is-drive"), /width:\s*28px/);
  assert.match(bodiesFor(".attach-tile-action.is-drive"), /height:\s*28px/);
});

test("tile and preview-card download buttons share the 28px square rule", () => {
  for (const selector of [
    ".attach-tile-action.ghost-chip.dl-morph.is-icon-btn",
    ".file-preview-card .attach-preview-actions .ghost-chip.dl-morph.is-icon-btn",
    ".attach-preview-actions .ghost-chip.dl-morph.is-icon-btn",
  ]) {
    const body = bodiesFor(selector);
    assert.match(body, /width:\s*28px/, selector);
    assert.match(body, /overflow:\s*hidden/, selector);
  }
});

test("the in-button download progress bar stays inside the 28px square", () => {
  const bar = bodiesFor(".attach-download-bar");
  assert.match(bar, /left:\s*5px/);
  assert.match(bar, /right:\s*5px/);
  assert.match(bar, /position:\s*absolute/);
});

test("the Finder check badge sits in the corner and uses the download-ok colors", () => {
  const badge = bodiesFor(".dl-finder-badge");
  assert.match(badge, /position:\s*absolute/);
  assert.match(badge, /right:\s*-1px/);
  assert.match(badge, /bottom:\s*-1px/);
  assert.match(badge, /width:\s*9px/);
  assert.match(badge, /height:\s*9px/);
  assert.match(badge, /background:\s*var\(--dl-ok\)/);
});

test("Finder face colors exist for default, light, and dark", () => {
  assert.match(css, /:root\s*\{[^}]*--finder-face:\s*#d5dbe4/);
  assert.match(css, /:root\[data-theme="light"\]\s*\{[^}]*--finder-face:\s*#eef1f5/);
  assert.match(css, /:root\[data-theme="dark"\][^}]*--dl-ok:\s*#8dbe9f/);
  assert.match(css, /prefers-color-scheme:\s*light[^}]*:root:not\(\[data-theme\]\)[^}]*--finder-face:\s*#eef1f5/s);
});
