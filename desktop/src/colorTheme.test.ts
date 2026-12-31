import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  COLOR_PRESETS,
  contrastFg,
  contrastRatio,
  formatThemeExport,
  paletteFromCore,
  paletteFromHue,
  hexToHsl,
  hslToHex,
  accentIsGrayish,
  parseHex,
  parseThemeExport,
  relativeLuminance,
  effectiveThemeCardId,
  resolveColors,
  resolvePalette,
  DEFAULT_COLORS,
  type ColorThemeState,
  type ColorScheme,
  type ThemeColors,
} from "./colorTheme.ts";

test("parseHex accepts 3, 6, and 8 digit values", () => {
  assert.equal(parseHex("#abc"), "#AABBCC");
  assert.equal(parseHex("d57878"), "#D57878");
  assert.equal(parseHex("#5B9CFFAA"), "#5B9CFF");
  assert.equal(parseHex("nope"), null);
});

test("parseThemeExport reads csv and json", () => {
  const csv = parseThemeExport("#111111, #2A2A2A, #5B9CFF, #A3A3A3");
  assert.deepEqual(csv, {
    navigation: "#111111",
    selected: "#2A2A2A",
    presence: "#5B9CFF",
    notifications: "#A3A3A3",
  });
  const json = parseThemeExport(JSON.stringify(csv));
  assert.deepEqual(json, csv);
  assert.equal(formatThemeExport(csv!), "#111111,#2A2A2A,#5B9CFF,#A3A3A3");
  assert.equal(parseThemeExport("only-two,#fff"), null);
});

test("z8l is the default resolved palette", () => {
  const z8l = COLOR_PRESETS[0];
  assert.equal(z8l.id, "z8l");
  assert.equal(z8l.dark.navigation, "#09090A");
  assert.equal(z8l.light.navigation, "#F4F2ED");
  assert.equal(z8l.dark.presence, "#8DBE9F");
  assert.equal(z8l.light.presence, "#3D7A59");
  assert.deepEqual(resolveColors(), z8l.dark);
});

function assertReadable(scheme: ColorScheme, colors: ThemeColors, label: string) {
  const navFg = contrastFg(colors.navigation);
  const selectedFg = contrastFg(colors.selected);
  const navRatio = contrastRatio(colors.navigation, navFg);
  const selectedRatio = contrastRatio(colors.selected, selectedFg);
  assert.ok(navRatio >= 4.5, `${label} ${scheme} nav text ${navRatio.toFixed(2)}`);
  assert.ok(selectedRatio >= 4.5, `${label} ${scheme} selected text ${selectedRatio.toFixed(2)}`);
  assert.ok(
    contrastRatio(colors.navigation, colors.presence) >= 2.2,
    `${label} ${scheme} presence on nav ${contrastRatio(colors.navigation, colors.presence).toFixed(2)}`,
  );
  assert.ok(
    contrastRatio(colors.navigation, colors.notifications) >= 2.2,
    `${label} ${scheme} notify on nav ${contrastRatio(colors.navigation, colors.notifications).toFixed(2)}`,
  );
  assert.notEqual(relativeLuminance(colors.navigation) > 0.4, scheme === "dark");
}

test("every preset is readable in light and dark", () => {
  for (const preset of COLOR_PRESETS) {
    assertReadable("dark", preset.dark, preset.id);
    assertReadable("light", preset.light, preset.id);
  }
});

test("hex and hsl round-trip through the color dial", () => {
  for (const hex of ["#101113", "#8DBE9F", "#F4F5F7", "#000000", "#FFFFFF", "#5B9CFF"]) {
    const hsl = hexToHsl(hex);
    assert.ok(hsl);
    const next = hslToHex(hsl.h, hsl.s, hsl.l);
    const again = hexToHsl(next);
    assert.ok(again);
    assert.equal(hslToHex(again.h, again.s, again.l), next);
  }
  assert.equal(hslToHex(200, 0, 100), "#FFFFFF");
  assert.equal(hslToHex(20, 80, 0), "#000000");
});

test("a gray accent asks the charts for their own blue", () => {
  assert.equal(accentIsGrayish("#2A2C31"), true);
  assert.equal(accentIsGrayish("#E4E5EA"), true);
  assert.equal(accentIsGrayish("#2C2C2C"), true);
  assert.equal(accentIsGrayish("#6B7280"), true);
  assert.equal(accentIsGrayish("#8DBE9F"), false);
  assert.equal(accentIsGrayish("#1E3D32"), false);
  assert.equal(accentIsGrayish("#1E3A5F"), false);
  assert.equal(accentIsGrayish("#E879F9"), false);
});

test("monochrome is a Linear-like gray preset", () => {
  const mono = COLOR_PRESETS.find((preset) => preset.id === "monochrome");
  assert.ok(mono);
  assert.equal(mono.name, "Monochrome");
  for (const scheme of ["dark", "light"] as const) {
    const colors = mono[scheme];
    for (const token of ["navigation", "selected", "presence", "notifications"] as const) {
      const { r, g, b } = hexToRgb(colors[token]) ?? { r: -1, g: -2, b: -3 };
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 12, `${scheme} ${token} stays gray`);
    }
  }
});

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const parsed = parseHex(hex);
  if (!parsed) return null;
  const value = Number.parseInt(parsed.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

test("paletteFromHue stays light/dark friendly", () => {
  for (const hue of [12, 80, 160, 220, 300]) {
    const palette = paletteFromHue(hue);
    assertReadable("dark", palette.dark, `hue-${hue}`);
    assertReadable("light", palette.light, `hue-${hue}`);
  }
});

test("adapted T3 built-ins carry full palettes", () => {
  for (const id of ["graphite-teal", "monochrome-graphite"]) {
    const preset = COLOR_PRESETS.find((item) => item.id === id);
    assert.ok(preset?.palettes, id);
    assert.equal(preset.palettes.dark.navigation, preset.dark.navigation);
    assert.equal(preset.palettes.light.selected, preset.light.selected);
  }
});

test("per-mode theme halves pin light and dark independently", () => {
  const state: ColorThemeState = {
    presetId: "z8l",
    windowGradient: false,
    windowGradientIntensity: 62,
    windowGradientAngle: 165,
    custom: { light: { ...DEFAULT_COLORS.light }, dark: { ...DEFAULT_COLORS.dark } },
    customThemes: [],
    activeCustomThemeId: null,
    modeThemes: { light: "preset:graphite-teal", dark: "preset:monochrome-graphite" },
  };
  assert.equal(effectiveThemeCardId(state, "light"), "preset:graphite-teal");
  assert.equal(effectiveThemeCardId(state, "dark"), "preset:monochrome-graphite");
  assert.equal(resolveColors(state, "light").selected, "#0F766E");
  assert.equal(resolveColors(state, "dark").selected, "#E8E8E6");
  assert.equal(resolvePalette(state, "light")?.canvas, "#F3F7F6");
  assert.equal(resolvePalette(state, "dark")?.canvas, "#17181A");
  const unpinned: ColorThemeState = { ...state, modeThemes: { light: null, dark: null } };
  assert.equal(effectiveThemeCardId(unpinned, "dark"), "preset:z8l");
  assert.equal(resolvePalette(unpinned, "dark"), null);
});

test("four locked defaults and an even catalog", () => {
  assert.deepEqual(
    COLOR_PRESETS.filter((preset) => !preset.catalog).map((preset) => preset.id),
    ["z8l", "graphite-teal", "monochrome-graphite", "harbor"],
  );
  const catalog = COLOR_PRESETS.filter((preset) => preset.catalog);
  assert.equal(catalog.length, 18);
  assert.equal(catalog.length % 2, 0);
  assert.ok(catalog.some((preset) => preset.id === "copper-canyon"));
});

test("appearance has no listed theme-color settings and catalog backdrop stays clear", () => {
  const settings = readFileSync(new URL("./components/SettingsTheme.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(settings, />\s*Theme colors\s*</);
  assert.doesNotMatch(settings, /Surprise me/);
  assert.doesNotMatch(settings, /> Add theme/);
  assert.match(settings, /> Create theme/);
  assert.match(settings, /> Catalog/);
  assert.match(settings, /className="theme-editor-backdrop is-catalog"/);
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  assert.match(
    css,
    /\.theme-editor-backdrop\.is-catalog \{[^}]*background: transparent;[^}]*backdrop-filter: none;/s,
  );
});

test("contrastFg stays readable on every theme surface and gray", () => {
  const surfaces = ["navigation", "selected", "presence", "notifications", "hover", "elevated"] as const;
  for (const preset of COLOR_PRESETS) {
    for (const scheme of ["dark", "light"] as const) {
      for (const surface of surfaces) {
        const palette = preset.palettes?.[scheme] ?? paletteFromCore(preset[scheme], scheme);
        const bg = palette[surface];
        const ratio = contrastRatio(bg, contrastFg(bg));
        assert.ok(ratio >= 4.5, `${preset.id} ${scheme} ${surface} ${bg} ratio ${ratio.toFixed(2)}`);
      }
    }
  }
  for (let v = 0; v <= 255; v += 5) {
    const hex = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
    assert.ok(contrastRatio(hex, contrastFg(hex)) >= 4.5, `${hex} ratio`);
  }
});
