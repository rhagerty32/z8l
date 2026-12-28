import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Small text tokens must clear WCAG AA (4.5:1) on every surface they sit on.
 * Light --text-3 was 2.98-3.34:1 and light --danger inherited the dark
 * theme's #ff6b6b at 2.48-2.78:1; both are pinned here so they cannot drift back.
 */
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.css"), "utf8");

/** Declarations of the first block whose selector contains `marker`. */
function block(marker: string): Record<string, string> {
  const at = css.indexOf(marker);
  assert.notEqual(at, -1, `missing block ${marker}`);
  const open = css.indexOf("{", at);
  const close = css.indexOf("\n}", open);
  const body = css.slice(open, close === -1 ? undefined : close);
  const vars: Record<string, string> = {};
  for (const match of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[match[1]!] = match[2]!.trim();
  return vars;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const lightBlocks = [block(":root:not([data-theme])"), block(':root[data-theme="light"]')];
const darkBlocks = [block(":root {"), block(':root[data-theme="dark"]')];

test("both light blocks agree on --text-3 and --danger", () => {
  for (const name of ["--text-3", "--danger"]) {
    assert.equal(lightBlocks[0]![name], lightBlocks[1]![name], `${name} drifted between light blocks`);
    assert.match(lightBlocks[0]![name] ?? "", /^#[0-9a-f]{6}$/i, `${name} must be set in light, not inherited`);
  }
});

test("light small-text tokens clear 4.5:1 on light surfaces", () => {
  const surfaces = ["--bg", "--bg-card", "--bg-list", "--bg-elev"];
  for (const vars of lightBlocks) {
    for (const token of ["--text-3", "--danger"]) {
      for (const surface of surfaces) {
        const ratio = contrast(vars[token]!, vars[surface]!);
        assert.ok(ratio >= 4.5, `${token} ${vars[token]} on ${surface} ${vars[surface]} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test("dark small-text tokens clear 4.5:1 on dark surfaces", () => {
  // --bg-list in dark is a color-mix; the solid surfaces bound it.
  const surfaces = ["--bg", "--bg-card", "--bg-elev", "--row-selected"];
  for (const vars of darkBlocks) {
    for (const token of ["--text-3", "--danger"]) {
      assert.match(vars[token] ?? "", /^#[0-9a-f]{6}$/i, `${token} must be set in dark`);
      for (const surface of surfaces) {
        const ratio = contrast(vars[token]!, vars[surface]!);
        assert.ok(ratio >= 4.5, `${token} ${vars[token]} on ${surface} ${vars[surface]} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});
