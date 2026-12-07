import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COLOR_PRESETS, contrastRatio } from "./colorTheme.ts";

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

test("color themes never repaint the thread's secondary text or background", () => {
  for (const name of ["--text-2", "--bg-thread", "--bg-list"]) {
    assert.ok(!themeSource.includes(`"${name}"`), `${name} is set by applyColorTheme`);
  }
});

test("Loading the rest is at least 4.5:1 in light and dark for every shipped theme", () => {
  for (const { scheme, selector } of SCHEMES) {
    const body = block(selector);
    const fg = token(body, "--text-2", selector);
    const bg = token(body, "--bg-thread", selector);
    for (const preset of COLOR_PRESETS) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${preset.name} ${scheme} (${selector}): ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("Loading the rest on a white rich-mail card is at least 4.5:1 in both schemes", () => {
  const body = rule(".bubble.is-rich-mail .bubble-loading");
  const fg = /--bubble-loading-fg:\s*(#[0-9a-f]{6})/i.exec(body)?.[1];
  assert.ok(fg);
  assert.ok(contrastRatio(fg, "#ffffff") >= 4.5, `${fg} on #fff is ${contrastRatio(fg, "#ffffff").toFixed(2)}:1`);
});
