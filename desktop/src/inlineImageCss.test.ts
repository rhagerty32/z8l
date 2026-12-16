import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/** Static checks for the message hover and inline image hover CSS (the handoff's "nothing moves, nothing animates"). */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function bodiesFor(selector: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out;
}

test("message hover is a ::before wash on the row: --hover, radius 10, 10 px bleed, no transition", () => {
  const body = bodiesFor(".bubble-row::before").join(";");
  assert.match(body, /inset:\s*0 -10px/);
  assert.match(body, /border-radius:\s*10px/);
  assert.match(body, /background:\s*var\(--hover\)/);
  assert.match(body, /pointer-events:\s*none/);
  assert.match(body, /z-index:\s*-1/);
  assert.doesNotMatch(body, /transition/);
  assert.match(bodiesFor(".bubble-row:hover::before").join(";"), /display:\s*block/);
  assert.match(bodiesFor(".thread-scroll.is-scrolling .bubble-row::before").join(";"), /display:\s*none/);
});

test("the old explicit clear-hover rule on bubbles is gone", () => {
  assert.doesNotMatch(css, /\.bubble:hover:not\(\.is-rich-mail\)/);
});

test("inline image hover and chips never animate", () => {
  const start = css.indexOf(".bubble-body.is-html .inline-img {");
  assert.ok(start > 0);
  const section = css.slice(start, css.indexOf(".attach-preview-overlay.is-inline-zoom", start));
  assert.doesNotMatch(section, /transition|animation/);
  assert.doesNotMatch(section, /transform:\s*scale/);
});

test("the wrapper takes the picture's margin and radius, the picture gives its margin up", () => {
  const wrapper = bodiesFor(".bubble-body.is-html .inline-img").join(";");
  assert.match(wrapper, /margin:\s*8px 0/);
  assert.match(wrapper, /border-radius:\s*6px/);
  assert.match(bodiesFor(".bubble-body.is-html .inline-img > img").join(";"), /margin:\s*0/);
});

test("every --iz token exists in the dark root, the light media query, and both explicit themes", () => {
  const tokens = ["--iz-img-ring", "--iz-img-scrim", "--iz-chip-bg", "--iz-chip-border", "--iz-chip-hover", "--iz-chip-press", "--iz-broken-well", "--iz-broken-border"];
  for (const token of tokens) {
    const count = css.match(new RegExp(`${token}:\\s*#`, "g"))?.length ?? 0;
    assert.equal(count, 4, `${token} defined ${count} times`);
  }
  assert.match(css, /:root\[data-theme="light"\][^}]*--iz-img-ring:\s*#1f212429/);
  assert.match(css, /:root\[data-theme="dark"\][^}]*--iz-img-ring:\s*#f4f2ed33/);
});

test("expand chip is 24 px, radius 6, on the chip tokens", () => {
  const chip = bodiesFor(".inline-img-expand").join(";");
  assert.match(chip, /width:\s*24px/);
  assert.match(chip, /height:\s*24px/);
  assert.match(chip, /border-radius:\s*6px/);
  assert.match(chip, /background:\s*var\(--iz-chip-bg\)/);
  assert.match(chip, /border:\s*1px solid var\(--iz-chip-border\)/);
  assert.match(bodiesFor(".inline-img-expand:hover").join(";"), /var\(--iz-chip-hover\)/);
  assert.match(bodiesFor(".inline-img-expand:active").join(";"), /var\(--iz-chip-press\)/);
});

test("the viewer scrim never takes clicks, so a backdrop click reaches the overlay and closes", () => {
  const scrim = bodiesFor(".inline-zoom-scrim").join(";");
  assert.match(scrim, /pointer-events:\s*none/);
  assert.match(bodiesFor(".inline-zoom-ghost").join(";"), /pointer-events:\s*none/);
});

test("broken tile uses the handoff's exact well, border, padding and type", () => {
  assert.match(css, /:root\[data-theme="light"\][^}]*--iz-broken-well:\s*#1f212407/);
  assert.match(css, /:root\[data-theme="light"\][^}]*--iz-broken-border:\s*#1f21241a/);
  assert.match(css, /:root\[data-theme="dark"\][^}]*--iz-broken-well:\s*#f4f2ed07/);
  assert.match(css, /:root\[data-theme="dark"\][^}]*--iz-broken-border:\s*#f4f2ed17/);
  const tile = bodiesFor(".bubble-body.is-html .inline-img-broken").join(";");
  assert.match(tile, /padding:\s*0 8px 0 14px/);
  assert.match(tile, /gap:\s*10px/);
  const title = bodiesFor(".inline-img-broken-text::before").join(";");
  assert.match(title, /font-size:\s*12px/);
  assert.match(title, /line-height:\s*16\.2px/);
  assert.match(title, /font-weight:\s*500/);
  assert.match(title, /letter-spacing:\s*-0\.12px/);
  assert.match(title, /color:\s*var\(--text-2\)/);
  const detail = bodiesFor(".inline-img-broken-text::after").join(";");
  assert.match(detail, /font-size:\s*11px/);
  assert.match(detail, /line-height:\s*14\.3px/);
  assert.match(detail, /color:\s*var\(--text-3\)/);
  assert.match(bodiesFor(".inline-img-broken-text").join(";"), /gap:\s*1px/);
  const retry = bodiesFor(".inline-img-retry").join(";");
  assert.match(retry, /gap:\s*5px/);
  assert.match(retry, /padding:\s*0 8px 0 7px/);
  assert.match(retry, /font-size:\s*11px/);
  assert.match(retry, /font-weight:\s*500/);
});

test("link chip is 11 px / 500 with 0 8 0 7 padding, and the expand icon goes to --text on hover and press", () => {
  const link = bodiesFor(".inline-img-link").join(";");
  assert.match(link, /font-size:\s*11px/);
  assert.match(link, /font-weight:\s*500/);
  assert.match(link, /padding:\s*0 8px 0 7px/);
  assert.match(bodiesFor(".inline-img-expand").join(";"), /color:\s*var\(--text-2\)/);
  assert.match(bodiesFor(".inline-img-expand:hover").join(";"), /color:\s*var\(--text\)/);
  assert.match(bodiesFor(".inline-img-expand:active").join(";"), /color:\s*var\(--text\)/);
});
