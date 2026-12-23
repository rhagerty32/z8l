import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { frameHidesOwnScroll, richPreviewBodyCap, htmlFrameStyle, INLINE_MAX, INLINE_MIN, inlineFrameHeight } from "./htmlFrameSize.ts";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
const viewer = readFileSync(new URL("./components/RawHtmlViewer.tsx", import.meta.url), "utf8");

test("the fullscreen preview frame has no measured height: CSS makes it fill the modal", () => {
  const style = htmlFrameStyle("fill", 290, { width: 640, height: 290 });
  assert.equal(style.height, undefined);
  assert.equal(style.width, undefined);
  // The email scrolls once, inside the frame, instead of a short frame inside a tall white card.
  assert.equal(frameHidesOwnScroll("fill"), false);
  assert.match(viewer, /<RawHtmlViewer html=\{html\} variant="fill"/);
  const at = css.indexOf("\n.html-preview-body .raw-html-frame {");
  const rule = css.slice(at, css.indexOf("}", at));
  assert.match(rule, /flex:\s*1/);
  assert.match(rule, /height:\s*100%/);
});

test("the in-thread frame is as tall as its document, with no scroll of its own", () => {
  assert.equal(inlineFrameHeight(2400), 2402);
  assert.equal(inlineFrameHeight(40), INLINE_MIN + 2);
  assert.equal(inlineFrameHeight(Number.NaN), INLINE_MIN + 2);
  assert.equal(inlineFrameHeight(10 ** 7), INLINE_MAX);
  assert.ok(INLINE_MAX >= 20000, "a long newsletter is not silently cut at 8,000px");
  assert.equal(htmlFrameStyle("inline", 2402, { width: 0, height: 0 }).height, 2402);
  assert.equal(frameHidesOwnScroll("inline"), true);
});

test("the in-thread frame re-measures when fonts load and when its document resizes", () => {
  assert.match(viewer, /doc\.fonts\?\.ready/);
  assert.match(viewer, /new Observer\(onContent\)/);
});

test("a rich mail bubble clamps bubble-rich-mail, and overflow measures that same box", () => {
  const thread = readFileSync(new URL("./components/Thread.tsx", import.meta.url), "utf8");
  assert.match(thread, /richLayout \? "bubble-rich-mail" : "message-clamp"/);
  assert.match(thread, /richLayout\s*\?\s*root\.querySelector<HTMLElement>\("\.bubble-rich-mail"\)/);
  assert.match(thread, /presentThreadQuote/);
  assert.match(thread, /threadQuoteStyle/);
});

test("a collapsed HTML card is tall enough for a newsletter's headline, and matches the CSS", () => {
  for (const length of ["small", "medium", "large"] as const) {
    const cap = richPreviewBodyCap(length)!;
    const textCap = { small: 140, medium: 260, large: 440 }[length];
    assert.ok(cap > textCap, length);
    const selector = `[data-msg-preview="${length}"] .bubble.is-clamped.is-rich-mail .bubble-rich-mail {`;
    const at = css.indexOf(selector);
    assert.ok(at >= 0, selector);
    assert.match(css.slice(at, css.indexOf("}", at)), new RegExp(`max-height:\\s*${cap}px`));
  }
  assert.equal(richPreviewBodyCap("unlimited"), null);
});

test("a clipped bubble shows a Show more button, not just a fade", () => {
  const thread = readFileSync(new URL("./components/Thread.tsx", import.meta.url), "utf8");
  assert.match(thread, /className="bubble-more"/);
  assert.match(thread, /"Show full email"/);
});

test("the scrolling thread does not mount a sandboxed HTML document", () => {
  const thread = readFileSync(new URL("./components/Thread.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(thread, /variant="inline"/);
  assert.match(thread, /View original/);
  assert.doesNotMatch(css, /\.bubble-col \{[^}]*content-visibility/);
  assert.match(css, /\.bubble\.is-clamped:not\(\.is-rich-mail\) \.message-clamp \{[^}]*mask-image:\s*linear-gradient/);
  assert.match(css, /\.bubble\.is-clamped:not\(\.is-rich-mail\) \.bubble-clamp-fade \{[^}]*display:\s*none/);
  assert.match(css, /transition:\s*--inspector-col/);
});
