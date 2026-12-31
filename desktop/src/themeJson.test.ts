import assert from "node:assert/strict";
import test from "node:test";
import {
  exampleCustomTheme,
  formatCustomThemeJson,
  llmThemePrompt,
  parseCustomThemeJson,
  themeDownloadFilename,
  themeShareCode,
} from "./themeJson.ts";

test("custom theme JSON round-trips both palettes and metadata", () => {
  const example = { ...exampleCustomTheme(), name: "Graphite Teal", id: "graphite-teal", description: "Cool graphite." };
  const parsed = parseCustomThemeJson(formatCustomThemeJson(example));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.theme?.name, "Graphite Teal");
  assert.equal(parsed.theme?.description, "Cool graphite.");
  assert.equal(parsed.theme?.dark.selected, example.dark.selected);
  assert.equal(parsed.theme?.light.list, example.light.list);
});

test("custom theme JSON reports syntax, field, and contrast problems", () => {
  assert.match(parseCustomThemeJson("{nope").errors[0], /JSON syntax error/);
  const bad = parseCustomThemeJson(JSON.stringify({ name: "Bad", colors: { selected: "teal" } }));
  assert.ok(bad.errors.some((error) => error.includes("colors.selected")));
  const low = exampleCustomTheme();
  low.dark.text = low.dark.list;
  const parsed = parseCustomThemeJson(formatCustomThemeJson(low));
  assert.ok(parsed.warnings.some((warning) => warning.includes("text on list")));
});

test("T3 theme files map onto z8l palette fields", () => {
  const parsed = parseCustomThemeJson(JSON.stringify({
    version: 1,
    id: "graphite-teal",
    name: "Graphite Teal",
    appearance: "dark",
    colors: {
      canvas: "#191B20", sidebar: "#121419", surface: "#21242B", surfaceRaised: "#272B33",
      text: "#F2F4F8", textMuted: "#AEB5C0", border: "#363C47", accent: "#2DD4BF",
      focus: "#2DD4BF", update: "#38BDF8", error: "#F87171", warning: "#FBBF24",
      terminalBackground: "#121419",
    },
    variants: { light: { canvas: "#F3F7F6", sidebar: "#E9F0EE", surface: "#FFFFFF", text: "#16211E", accent: "#0F766E" } },
  }));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.theme?.dark.navigation, "#121419");
  assert.equal(parsed.theme?.dark.selected, "#2DD4BF");
  assert.equal(parsed.theme?.light.selected, "#0F766E");
});

test("share links and LLM prompt carry the full schema", () => {
  const example = exampleCustomTheme();
  const parsed = parseCustomThemeJson(themeShareCode(example));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.theme?.name, example.name);
  const prompt = llmThemePrompt(example);
  for (const field of ["canvas", "navigation", "list", "thread", "elevated", "textMuted", "selected", "presence", "notifications", "danger"]) {
    assert.match(prompt, new RegExp(`- ${field}:`));
  }
  assert.match(prompt, /4\.5:1/);
  assert.match(prompt, /ONLY one JSON object/);
});

test("themeDownloadFilename pre-names the file after the theme", () => {
  assert.equal(themeDownloadFilename("Newsroom"), "Newsroom.json");
  assert.equal(themeDownloadFilename("  My / Cool: Theme? "), "My Cool Theme.json");
  assert.equal(themeDownloadFilename(""), "z8l-theme.json");
});
