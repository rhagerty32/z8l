import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function bodiesFor(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out.join(";");
}

test("send and draft motion uses transform and opacity, not layout", () => {
  assert.match(bodiesFor(".composer-send:active:not(:disabled)"), /transform:\s*scale\(0\.97\)/);
  assert.match(bodiesFor(".composer-send-spin"), /animation:\s*composer-send-spin/);
  assert.match(bodiesFor(".sidebar-send-queue-hairline"), /transform:\s*scaleX\(1\)/);
  assert.match(bodiesFor(".sidebar-send-queue-hairline"), /animation:\s*send-undo-hairline/);
  const hairline = css.slice(css.indexOf("@keyframes send-undo-hairline"), css.indexOf("@keyframes send-undo-hairline") + 120);
  assert.match(hairline, /transform:\s*scaleX\(0\)/);
  assert.doesNotMatch(hairline, /(?:width|height|margin|padding):/);
  assert.match(bodiesFor(".composer-send-handoff"), /animation:\s*composer-send-handoff/);
  assert.match(css, /@keyframes composer-send-handoff[\s\S]*?transform:\s*translateY\(8px\)/);
  assert.match(css, /@keyframes send-undo-hairline[\s\S]*?transform:\s*scaleX\(0\)/);
});

test("reduced motion drops send travel and keeps the status captions", () => {
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  .composer-send"));
  assert.match(reduced, /\.composer-send-spin/);
  assert.match(reduced, /animation:\s*none/);
  assert.match(reduced, /\.composer-send-handoff \{\s*display:\s*none/);
});

test("composer send queue exists and draft save state has no visual caption", () => {
  const composer = readFileSync(join(here, "components/Composer.tsx"), "utf8");
  const thread = readFileSync(join(here, "components/Thread.tsx"), "utf8");
  assert.doesNotMatch(composer, /composer-draft-save/);
  assert.doesNotMatch(composer, />\s*(?:Saving|Saved)\s*</);
  assert.doesNotMatch(css, /composer-draft-save/);
  assert.match(
    composer,
    /draftPhase === "failed" \? \(\s*<span className="sr-only" role="status">\s*Couldn’t save draft/,
  );
  assert.match(composer, /composer-send-spin/);
  assert.match(composer, /composer-send-handoff/);
  // No inline Unsend/progress beside the message — sidebar bar only.
  assert.doesNotMatch(thread, /bubble-undo/);
  assert.doesNotMatch(thread, /unsendShown/);
  assert.match(thread, /bubble-send-slot/);
  assert.match(thread, /Sending/);
  assert.match(thread, /justSentSendIDs/);
  assert.doesNotMatch(thread, /showName \|\| showTime \|\| unsendShown/);
  const sidebar = readFileSync(join(here, "components/Sidebar.tsx"), "utf8");
  assert.match(sidebar, /sidebar-send-queue-hairline/);
  assert.match(sidebar, /Sending…/);
  assert.match(sidebar, /aria-label=\{label\}/);
});

test("send status overlays the bubble and does not enter the header flow", () => {
  const slot = bodiesFor(".bubble-send-slot");
  assert.match(slot, /position:\s*absolute/);
  assert.match(slot, /left:\s*100%/);
  assert.match(bodiesFor(".bubble-meta"), /flex-wrap:\s*nowrap/);
});

test("sidebar send queue uses text actions, not filled pills", () => {
  const btn = bodiesFor(".sidebar-send-queue-btn");
  assert.match(btn, /background:\s*transparent/);
  assert.doesNotMatch(btn, /background:\s*var\(--action\)/);
  assert.match(bodiesFor(".sidebar-send-queue"), /background:\s*none/);
  assert.match(bodiesFor(".sidebar-send-queue-hairline"), /animation:\s*send-undo-hairline/);
});

test("sidebar-closed undo floats centered on the thread list pane, smooth on toggle", () => {
  const sidebar = readFileSync(join(here, "components/Sidebar.tsx"), "utf8");
  assert.match(sidebar, /floating\n\s+visible=\{isMobile \? !openMobile : !interactive\}/);
  assert.match(sidebar, /inert=\{!visible\}/);
  // The list pane is the anchor; the pill centers on its real rect at any
  // pane width/layout, caps its width to the pane, and falls back to the
  // old bottom-left spot when no list pane exists.
  assert.match(bodiesFor(".list-pane"), /anchor-name:\s*--z8l-thread-list/);
  const pill = bodiesFor(".sidebar-send-queue.is-floating");
  assert.match(pill, /position:\s*fixed/);
  assert.match(pill, /position-anchor:\s*--z8l-thread-list/);
  assert.match(pill, /left:\s*anchor\(center, calc\(12px \+ min\(124px, 50vw - 12px\)\)\)/);
  assert.match(pill, /width:\s*min\(248px, calc\(anchor-size\(width, 272px\) - 24px\), calc\(100vw - 24px\)\)/);
  assert.match(pill, /bottom:\s*12px/);
  assert.match(pill, /opacity:\s*0/);
  assert.match(pill, /visibility:\s*hidden/);
  assert.match(pill, /transform:\s*translate\(-50%, 8px\) scale\(0\.98\)/);
  assert.match(pill, /transition:[\s\S]*200ms/);
  const shown = bodiesFor(".sidebar-send-queue.is-floating.is-visible");
  assert.match(shown, /opacity:\s*1/);
  assert.match(shown, /visibility:\s*visible/);
  assert.match(shown, /transform:\s*translateX\(-50%\)/);
  assert.match(shown, /pointer-events:\s*auto/);
  // Reduced motion drops the travel but keeps the centering shift.
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  .sidebar-send-queue.is-floating"));
  assert.match(reduced, /transition:\s*none/);
  assert.match(reduced, /transform:\s*translateX\(-50%\)/);
});

test("review, schedule, and send share one enable predicate", () => {
  const composer = readFileSync(join(here, "components/Composer.tsx"), "utf8");
  assert.match(composer, /<ReviewMenu[\s\S]*?disabled=\{!sendReady\}/);
  assert.match(composer, /<SendLaterMenu\s+disabled=\{!sendReady\}/);
  assert.match(composer, /className=\{queueing \|\| scheduling \? "composer-send is-queueing" : "composer-send"\}[\s\S]*?disabled=\{!sendReady\}/);
  assert.match(composer, /if \(sendReadyRef\.current\) toggleComposerReview/);
  const review = readFileSync(join(here, "components/ReviewBar.tsx"), "utf8");
  assert.match(review, /disabled=\{disabled\}/);
  assert.match(bodiesFor(".composer-review-toggle:disabled"), /opacity:\s*0\.4/);
});

test("copy-code pill hugs content and Copy uses action contrast tokens", () => {
  assert.match(bodiesFor(".otp-copy.is-list"), /width:\s*fit-content/);
  assert.match(bodiesFor(".otp-copy.is-list .otp-copy-label"), /background:\s*var\(--action\)/);
  assert.match(bodiesFor(".otp-copy.is-list .otp-copy-label"), /color:\s*var\(--action-ink\)/);
  assert.match(bodiesFor(".otp-copy.is-thread"), /padding:\s*12px/);
  assert.match(bodiesFor(".otp-copy.is-thread .otp-copy-label"), /background:\s*var\(--action\)/);
});

test("attachment preview grows so tile copy sits at the bottom", () => {
  assert.match(bodiesFor(".attach-tile-preview"), /flex:\s*1 1 auto/);
  assert.match(bodiesFor(".attach-tile-copy"), /margin-top:\s*auto/);
});

test("Aa toggle fades formatting in like the iOS composer", () => {
  const composer = readFileSync(join(here, "components/Composer.tsx"), "utf8");
  assert.match(composer, /composer-format-toggle/);
  assert.match(composer, /aria-pressed=\{formatOn\}/);
  assert.match(composer, /inert=\{!formatOn\}/);
  assert.match(bodiesFor(".composer-format-reveal"), /opacity:\s*0/);
  assert.match(bodiesFor(".composer-format-reveal"), /180ms/);
  assert.match(bodiesFor(".composer-format-reveal.is-open"), /opacity:\s*1/);
});
