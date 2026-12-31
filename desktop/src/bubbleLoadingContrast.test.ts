import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COLOR_PRESETS, contrastRatio, hexToRgb } from "./colorTheme.ts";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
const themeSource = readFileSync(new URL("./colorTheme.ts", import.meta.url), "utf8");

function block(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `missing ${selector}`);
  return css.slice(at, css.indexOf("\n}", at));
}

function token(body: string, name: string, scope: string): string {
  const match = new RegExp(`\\s${name}:\\s*([^;]+);`).exec(body);
  assert.ok(match, `${name} in ${scope}`);
  const value = match[1]!.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  return ref ? token(body, ref[1]!, scope) : value;
}

/** `color-mix(in srgb, #fff 8%, var(--theme-nav, var(--bg)))` against a theme background. */
function threadSurface(value: string, base: string): string {
  const mix = /^color-mix\(in srgb,\s*(#[0-9a-fA-F]{3,8})\s+([\d.]+)%\s*,\s*var\(--theme-nav,\s*var\(--bg\)\)\)$/.exec(value);
  if (!mix) return value;
  const tint = hexToRgb(mix[1]!)!;
  const from = hexToRgb(base)!;
  const amount = Number(mix[2]) / 100;
  const channel = (a: number, b: number) => Math.round(a * (1 - amount) + b * amount).toString(16).padStart(2, "0");
  return `#${channel(from.r, tint.r)}${channel(from.g, tint.g)}${channel(from.b, tint.b)}`;
}

function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `missing rule ${selector}`);
  return css.slice(at, css.indexOf("\n}", at + 1));
}

const SCHEMES = [
  { scheme: "dark", selector: ":root" },
  { scheme: "dark", selector: ':root[data-theme="dark"]' },
  { scheme: "light", selector: ':root[data-theme="light"]' },
  { scheme: "light", selector: "  :root:not([data-theme])" },
] as const;

test("Loading the rest uses secondary text, not the hover tint", () => {
  const body = rule(".bubble-loading");
  assert.match(body, /--bubble-loading-fg:\s*var\(--text-2\)/);
  assert.match(body, /color:\s*var\(--bubble-loading-fg\)/);
  assert.doesNotMatch(body, /var\(--muted\)/);
  assert.doesNotMatch(rule(".bubble.is-filling::after"), /var\(--muted\)/);
});

test("full-palette themes repaint thread surfaces only with readable secondary text", () => {
  // T3-style themes carry their own surfaces; the invariant is contrast,
  // not abstinence: palette secondary text stays 4.5:1 on its thread well.
  assert.ok(themeSource.includes('"--text-2"'));
  for (const preset of COLOR_PRESETS) {
    if (!preset.palettes) continue;
    for (const scheme of ["light", "dark"] as const) {
      const palette = preset.palettes[scheme];
      const ratio = contrastRatio(palette.textMuted, palette.thread);
      assert.ok(ratio >= 4.5, `${preset.name} ${scheme}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test("Loading the rest is at least 4.5:1 in light and dark for every shipped theme", () => {
  for (const { scheme, selector } of SCHEMES) {
    const body = block(selector);
    const fg = token(body, "--text-2", selector);
    const thread = token(body, "--bg-thread", selector);
    const list = token(body, "--bg-list", selector);
    assert.equal(list, thread, `${selector}: the thread list and the thread pane share one well`);
    for (const preset of COLOR_PRESETS) {
      const base = scheme === "dark" ? preset[scheme].navigation : token(body, "--bg", selector);
      const bg = threadSurface(thread, base);
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${preset.name} ${scheme} (${selector}): ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
      if (scheme === "dark") {
        const well = hexToRgb(bg)!;
        const ground = hexToRgb(base)!;
        const lighter = well.r + well.g + well.b > ground.r + ground.g + ground.b;
        assert.ok(lighter, `${preset.name}: the well ${bg} is lighter than the background ${base}`);
      }
    }
  }
});

test("Loading the rest on a rich-mail card follows the theme and stays at least 4.5:1", () => {
  assert.match(rule(".bubble.is-rich-mail"), /background:\s*var\(--bg-elev\)/);
  assert.match(rule(".bubble.is-rich-mail .bubble-loading"), /--bubble-loading-fg:\s*var\(--text-2\)/);
  for (const { scheme, selector } of SCHEMES) {
    const body = block(selector);
    const fg = token(body, "--text-2", selector);
    const bg = token(body, "--bg-elev", selector);
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `${scheme} (${selector}): ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
});
