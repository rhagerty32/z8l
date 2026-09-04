import assert from "node:assert/strict";
import test from "node:test";
import {
  COLOR_PRESETS,
  contrastFg,
  contrastRatio,
  formatThemeExport,
  paletteFromHue,
  parseHex,
  parseThemeExport,
  relativeLuminance,
  resolveColors,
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
  assert.equal(z8l.dark.navigation, "#111111");
  assert.equal(z8l.light.navigation, "#ECECEE");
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

test("paletteFromHue stays light/dark friendly", () => {
  for (const hue of [12, 80, 160, 220, 300]) {
    const palette = paletteFromHue(hue);
    assertReadable("dark", palette.dark, `hue-${hue}`);
    assertReadable("light", palette.light, `hue-${hue}`);
  }
});
