import assert from "node:assert/strict";
import test from "node:test";
import {
  findHexTokens,
  hexTokenAt,
  hexToRgb,
  hsvToHex,
  normalizeHex,
  rgbToHex,
  rgbToHsv,
} from "./themeHex.ts";

test("normalizeHex accepts 3 and 6 digit values with or without #", () => {
  assert.equal(normalizeHex("#8db"), "#88DDBB");
  assert.equal(normalizeHex("8DBE9F"), "#8DBE9F");
  assert.equal(normalizeHex("#8DBE9"), null);
  assert.equal(normalizeHex("#GGGGGG"), null);
});

test("hex/rgb/hsv conversions round-trip", () => {
  assert.deepEqual(hexToRgb("#8DBE9F"), { r: 141, g: 190, b: 159 });
  assert.equal(rgbToHex({ r: 141, g: 190, b: 159 }), "#8DBE9F");
  for (const hex of ["#8DBE9F", "#09090A", "#F4F2ED", "#FF0000", "#123456"]) {
    assert.equal(hsvToHex(rgbToHsv(hexToRgb(hex)!)), hex);
  }
});

test("findHexTokens locates values, sections, and partial hexes", () => {
  const text = [
    "{",
    '  "name": "Custom theme",',
    '  "colors": {',
    '    "navigation": "#09090A",',
    '    "selected": "#8DBE9",',
    "  },",
    '  "variants": { "light": {',
    '    "selected": "#A7CDB4"',
    "  } }",
    "}",
  ].join("\n");
  const tokens = findHexTokens(text);
  assert.equal(tokens.length, 3);
  assert.deepEqual(
    tokens.map((token) => [token.key, token.section, token.value, token.valid]),
    [
      ["navigation", "colors", "#09090A", true],
      ["selected", "colors", "#8DBE9", false],
      ["selected", "light", "#A7CDB4", true],
    ],
  );
  for (const token of tokens) {
    assert.equal(text.slice(token.start, token.end), token.value);
  }
  assert.equal(tokens[1].line, 4);
  assert.equal(text.split("\n")[tokens[1].line][tokens[1].column], "#");
  assert.equal(hexTokenAt(tokens, tokens[0].start + 2)?.key, "navigation");
  assert.equal(hexTokenAt(tokens, 0), null);
});
