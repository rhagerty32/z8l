import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The summary peek lift moves the strip's box (top +10px, bottom +32px;
 * sides stay put). Without a hover bridge the box is a moving hover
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
  // One-line min-height only (skeleton/refresh stability); never two.
  assert.match(text, /min-height:\s*calc\(var\(--type-body\) \* 1\.4\)/);
  assert.doesNotMatch(text, /2\.8/);
  const skeleton = bodiesFor(".summary-peek-skeleton");
  assert.match(skeleton, /height:\s*calc\(var\(--type-body\) \* 1\.4\)/);
  assert.doesNotMatch(skeleton, /2\.8/);
});

test("hover never rewraps: horizontal geometry and text measure are state-invariant", () => {
  // Widening the strip on hover (28px -> 20px inset) rewrapped the
  // summary, flipped data-lines, and shifted scroll clearance.
  for (const sel of [
    ".summary-peek:hover",
    ".summary-peek.is-pinned",
    ".summary-peek.is-refreshing",
    ".summary-peek:focus-visible",
  ]) {
    const body = bodiesFor(sel);
    assert.doesNotMatch(body, /(^|;)\s*(left|right|width|margin|padding-(left|right))\s*:/, sel);
  }
  const rest = bodiesFor(".summary-peek");
  assert.match(rest, /left:\s*28px/);
  assert.match(rest, /right:\s*28px/);
  assert.doesNotMatch(rest, /transition:[^;]*(left|right)/);
  // Tag slot is fixed-width and always laid out; actions crossfade
  // over it with opacity only.
  assert.match(bodiesFor(".summary-peek-tag"), /width:\s*58px/);
  assert.match(bodiesFor(".summary-peek-actions"), /position:\s*absolute/);
  // Pretty wrapping fills line one; balance made ragged splits.
  assert.match(bodiesFor(".summary-peek-text"), /text-wrap:\s*pretty/);
});
