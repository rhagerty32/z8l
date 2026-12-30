import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PREVIEW_ROW_CAP, previewThreads, previewUsesRealThreads } from "./threadRowPreview.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("preview: real threads only with an account outside the UI-preview shell", () => {
  assert.equal(previewUsesRealThreads({ hasAccount: true, uiPreview: false, listedCount: 12 }), true);
  assert.equal(previewUsesRealThreads({ hasAccount: false, uiPreview: false, listedCount: 12 }), false);
  assert.equal(previewUsesRealThreads({ hasAccount: true, uiPreview: true, listedCount: 12 }), false);
  assert.equal(previewUsesRealThreads({ hasAccount: true, uiPreview: false, listedCount: 0 }), false);
});

test("preview: seed 0 keeps mailbox order, Randomize shuffles deterministically, both cap", () => {
  const listed = Array.from({ length: 200 }, (_, i) => i);
  assert.deepEqual(previewThreads(listed, 0), listed.slice(0, PREVIEW_ROW_CAP));
  const shuffled = previewThreads(listed, 1);
  assert.equal(shuffled.length, PREVIEW_ROW_CAP);
  assert.deepEqual(shuffled, previewThreads(listed, 1), "same seed, same rows");
  assert.notDeepEqual(shuffled, listed.slice(0, PREVIEW_ROW_CAP));
  assert.equal(new Set(shuffled).size, shuffled.length, "no duplicates");
  assert.ok(shuffled.every((n) => listed.includes(n)));
  assert.notDeepEqual(previewThreads(listed, 2), shuffled, "next press, new set");
  assert.deepEqual([...previewThreads([1, 2], 3)].sort(), [1, 2], "short lists shuffle whole");
  assert.deepEqual(listed.length, 200, "input untouched");
});

test("meatball: absolute overlay, hover reveals by paint only, nothing moves", () => {
  const css = strip(read("index.css"));
  // The time wrap is the overlay's anchor; the button is out of flow, left of the time.
  assert.match(css, /\.tl-time-wrap\{[^}]*position:relative/);
  const base = css.match(/\.conv-row \.conv-more\[data-row-action="more"\]\{([^}]*)\}/);
  assert.ok(base, "meatball overlay rule exists");
  assert.match(base[1], /position:absolute/);
  assert.match(base[1], /right:calc\(100% \+ 2px\)/);
  assert.match(base[1], /opacity:0/);
  assert.match(base[1], /visibility:hidden/);
  assert.match(base[1], /pointer-events:none/);
  // Reveal rules may only paint: no width/margin/display geometry that could shift the row.
  const geometry = /\b(?:width|height|min-width|min-height|margin[a-z-]*|padding[a-z-]*|display|flex[a-z-]*|grid[a-z-]*|gap|line-height|font-size|font-weight|letter-spacing)\s*:/;
  for (const m of css.matchAll(/([^{}]*\.conv-more\[data-row-action="more"\][^{}]*)\{([^}]*)\}/g)) {
    if (!/:hover|:focus|is-actions-open/.test(m[1])) continue;
    assert.doesNotMatch(m[2], geometry, `${m[1].trim()} must not change geometry`);
  }
  assert.match(css, /\.conv-row:hover \.conv-more\[data-row-action="more"\][^{]*\{[^}]*opacity:1/);
  assert.match(css, /\.conv-row\.is-actions-open \.conv-more\[data-row-action="more"\]/);
  assert.match(css, /\.conv-more\[data-row-action="more"\]:focus-visible/);
  // Rename still hides it, and reduced motion kills the fade.
  assert.match(css, /\.conv-row:has\(\.name-rename\) \.conv-more\[data-row-action="more"\]\{[^}]*opacity:0/);
  assert.match(css, /prefers-reduced-motion: reduce\)\{[^}]*\.conv-more\[data-row-action="more"\]\{transition:none\}/);
});

test("editor preview: real list, inert clicks, own scroll region", () => {
  const editor = read("components/ThreadRowEditor.tsx");
  assert.match(editor, /listedConversations\(/);
  assert.match(editor, /previewUsesRealThreads\(/);
  assert.match(editor, /previewThreads\(listed, seed\)/);
  // Clicks, context menu and drags in the preview do nothing.
  assert.match(editor, /onClick=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(editor, /onContextMenu=\{\(event\) => event\.preventDefault\(\)\}/);
  assert.match(editor, /tabIndex=\{-1\}/);
  const css = strip(read("index.css"));
  assert.match(css, /\.tl-editor-preview\{[^}]*overflow-y:auto/);
  assert.match(css, /\.tl-editor-preview\{[^}]*overscroll-behavior:contain/);
});
