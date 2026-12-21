import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The summary peek lift moves the strip's box (top +10px, bottom +32px,
 * sides out 8px). Without a hover bridge the box is a moving hover
 * target: a cursor near an edge — the refresh button especially — falls
 * off mid-lift, the strip drops back under it, and hover oscillates.
 * The bridge makes the hover area the union of resting and lifted
 * geometry; refreshing latches the lifted state; invisible actions are
 * never pointer targets at rest.
 */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function bodiesFor(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out.join(";");
}

test("peek hover bridge covers resting and lifted geometry", () => {
  const body = bodiesFor(".summary-peek::before");
  assert.match(body, /position:\s*absolute/);
  assert.match(body, /pointer-events:\s*auto/);
  // Bottom extension must reach past the 32px lift so the gap between
  // lifted strip and composer stays hoverable.
  const inset = /inset:\s*(-?\d+)px\s+(-?\d+)px\s+(-?\d+)px/.exec(body);
  assert.ok(inset, "bridge inset");
  assert.ok(Number(inset[1]) <= -10, "bridge extends above resting top");
  assert.ok(Number(inset[3]) <= -32, "bridge extends below lifted bottom");
});

test("refreshing latches the lifted state and visible actions", () => {
  assert.match(bodiesFor(".summary-peek.is-refreshing"), /transform:\s*translateY\(-32px\)/);
  assert.match(bodiesFor(".summary-peek.is-refreshing .summary-peek-actions"), /opacity:\s*1/);
  assert.match(
    bodiesFor(".summary-peek.is-refreshing .summary-peek-actions"),
    /pointer-events:\s*auto/,
  );
});

test("invisible actions are not pointer targets at rest", () => {
  const body = bodiesFor(".summary-peek-actions");
  assert.match(body, /opacity:\s*0/);
  assert.match(body, /pointer-events:\s*none/);
});

test("peek height fits content: no forced two-line text, one-line skeleton", () => {
  const text = bodiesFor(".summary-peek-text");
  assert.doesNotMatch(text, /min-height/);
  const skeleton = bodiesFor(".summary-peek-skeleton");
  assert.match(skeleton, /height:\s*calc\(var\(--type-body\) \* 1\.4\)/);
  assert.doesNotMatch(skeleton, /2\.8/);
});
