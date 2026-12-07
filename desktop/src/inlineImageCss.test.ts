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
  assert.match(bodiesFor("html.is-thread-scrolling .bubble-row::before").join(";"), /display:\s*none/);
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
