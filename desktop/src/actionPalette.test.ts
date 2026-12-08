import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ACTION_MIN_LABEL,
  ACTION_MIN_SURFACE,
  ACTION_SURFACES,
  COLOR_PRESETS,
  DEFAULT_COLORS,
  actionPalette,
  contrastRatio,
  hexToHsl,
  paletteFromHue,
  type ColorScheme,
} from "./colorTheme.ts";

const SCHEMES: ColorScheme[] = ["light", "dark"];

function assertPalette(name: string, accent: string, scheme: ColorScheme) {
  const p = actionPalette(accent, scheme);
  for (const [state, fill] of [
    ["bg", p.bg],
    ["hover", p.hover],
    ["press", p.press],
  ] as const) {
    const label = contrastRatio(fill, p.ink);
    assert.ok(label >= ACTION_MIN_LABEL, `${name} ${scheme} ${state} ${fill} label ${p.ink} is ${label.toFixed(2)}:1`);
    for (const surface of ACTION_SURFACES[scheme]) {
      const edge = contrastRatio(fill, surface);
      assert.ok(edge >= ACTION_MIN_SURFACE, `${name} ${scheme} ${state} ${fill} vs ${surface} is ${edge.toFixed(2)}:1`);
    }
  }
  assert.notEqual(p.hover, p.bg, `${name} ${scheme} hover must look different`);
  for (const surface of ACTION_SURFACES[scheme]) {
    assert.ok(contrastRatio(p.text, surface) >= ACTION_MIN_LABEL, `${name} ${scheme} action text on ${surface}`);
  }
  assert.ok(["#FFFFFF", "#111214"].includes(p.ink), `${name} ${scheme} ink is white or near-black`);
  return p;
}

test("every shipped theme gives Send a readable label and a visible fill, light and dark", () => {
  assert.ok(COLOR_PRESETS.length >= 9);
  for (const preset of COLOR_PRESETS) {
    for (const scheme of SCHEMES) assertPalette(preset.id, preset[scheme].selected, scheme);
  }
});

test("Monochrome becomes a solid ink fill with the inverse label", () => {
  const mono = COLOR_PRESETS.find((p) => p.id === "monochrome");
  assert.ok(mono);
  const light = actionPalette(mono.light.selected, "light");
  const dark = actionPalette(mono.dark.selected, "dark");
  assert.equal(light.mono, true);
  assert.equal(dark.mono, true);
  assert.ok((hexToHsl(light.bg)?.l ?? 100) < 15, `light fill ${light.bg} is near-black`);
  assert.equal(light.ink, "#FFFFFF");
  assert.ok((hexToHsl(dark.bg)?.l ?? 0) > 90, `dark fill ${dark.bg} is near-white`);
  assert.equal(dark.ink, "#111214");
  // The bug Brynn found: #BEBFC3 with a white label was 1.84:1.
  assert.ok(contrastRatio(light.bg, light.ink) > 12);
});

test("colored themes keep their hue", () => {
  for (const preset of COLOR_PRESETS) {
    for (const scheme of SCHEMES) {
      const p = actionPalette(preset[scheme].selected, scheme);
      if (p.mono) continue;
      const from = hexToHsl(preset[scheme].selected)?.h ?? 0;
      const to = hexToHsl(p.bg)?.h ?? 0;
      const diff = Math.min(Math.abs(from - to), 360 - Math.abs(from - to));
      assert.ok(diff < 8, `${preset.id} ${scheme} hue moved ${diff.toFixed(1)}°`);
    }
  }
});

test("an accent that already passes is used as is (default z8l green)", () => {
  assert.equal(actionPalette(DEFAULT_COLORS.light.selected, "light").bg, DEFAULT_COLORS.light.selected.toUpperCase());
  assert.equal(actionPalette(DEFAULT_COLORS.dark.selected, "dark").bg, DEFAULT_COLORS.dark.selected.toUpperCase());
});

test("custom hue themes and odd accents still pass", () => {
  for (let hue = 0; hue < 360; hue += 15) {
    const palette = paletteFromHue(hue);
    for (const scheme of SCHEMES) assertPalette(`hue ${hue}`, palette[scheme].selected, scheme);
  }
  for (const accent of ["#FFFFFF", "#000000", "#FFFF00", "#00FFFF", "#FF0000", "#808080", "not-a-color"]) {
    for (const scheme of SCHEMES) assertPalette(accent, accent, scheme);
  }
});

test("CSS fallbacks match the computed default palette", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  for (const scheme of SCHEMES) {
    const p = actionPalette(DEFAULT_COLORS[scheme].selected, scheme);
    for (const [name, value] of [
      ["--action", p.bg],
      ["--action-hover", p.hover],
      ["--action-press", p.press],
      ["--action-ink", p.ink],
      ["--action-text", p.text],
    ] as const) {
      assert.ok(css.toLowerCase().includes(`${name}: ${value.toLowerCase()};`), `${scheme} ${name} fallback ${value}`);
    }
  }
});

test("no primary button paints itself from raw --accent or the old clay", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  assert.ok(!css.includes("--clay"));
  for (const selector of [".settings-accounts .primary-chip {", ".reading-empty .primary-chip {", ".grok-bot-actions .primary-chip,"]) {
    const at = css.indexOf(selector);
    assert.ok(at >= 0, selector);
    const block = css.slice(at, css.indexOf("}", at));
    assert.match(block, /background: var\(--action\)/, selector);
    assert.match(block, /color: var\(--action-ink\)/, selector);
  }
});

function cssBlock(css: string, selector: string): string {
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `missing ${selector}`);
  return css.slice(at, css.indexOf("}", at));
}

test("account button is a solid accent fill with the action ink, not hardcoded green", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  const rest = cssBlock(css, "button.sidebar-account-btn {");
  assert.match(rest, /background: var\(--action\);/);
  assert.match(rest, /color: var\(--action-ink\);/);
  assert.doesNotMatch(rest, /#[0-9a-f]{3,8}\b/i, "rest state must not hardcode a color");
  assert.match(cssBlock(css, "button.sidebar-account-btn:hover {"), /background: var\(--action-hover\);/);
  assert.match(cssBlock(css, "button.sidebar-account-btn.is-on {"), /background: var\(--action-press\);/);
  assert.ok(css.includes("button.sidebar-account-btn:active,"), "pressed state");
  const focus = cssBlock(css, "button.sidebar-account-btn.context-menu-return:focus-visible:not(:active) {");
  assert.match(focus, /inset 0 0 0 1\.5px var\(--action-ink\)/);
  assert.match(cssBlock(css, "button.sidebar-account-btn .sidebar-name {"), /color: var\(--action-ink\);/);
  // Full ink, never dimmed: the palette only guarantees 4.5:1 for the ink itself.
  assert.match(cssBlock(css, "button.sidebar-account-btn .sidebar-email {"), /color: var\(--action-ink\);/);
});

test("account button name and email clear WCAG AA on rest, hover and pressed for every accent", () => {
  const accents: [string, string, ColorScheme][] = [];
  for (const preset of COLOR_PRESETS) for (const scheme of SCHEMES) accents.push([preset.id, preset[scheme].selected, scheme]);
  for (let hue = 0; hue < 360; hue += 15) {
    const palette = paletteFromHue(hue);
    for (const scheme of SCHEMES) accents.push([`hue ${hue}`, palette[scheme].selected, scheme]);
  }
  for (const [name, accent, scheme] of accents) {
    const p = actionPalette(accent, scheme);
    for (const fill of [p.bg, p.hover, p.press]) {
      const ratio = contrastRatio(p.ink, fill);
      assert.ok(ratio >= ACTION_MIN_LABEL, `${name} ${scheme} label ${p.ink} on ${fill} is ${ratio.toFixed(2)}:1`);
    }
  }
});
