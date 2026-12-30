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

test("hover pill: one cluster, time crossfades, nothing moves", () => {
  const css = strip(read("index.css"));
  assert.match(css, /\.conv-row>\.conv-hover-cluster\{[^}]*position:absolute/);
  assert.match(css, /\.conv-row>\.conv-hover-cluster\.is-side-right\{right:8px/);
  assert.match(css, /\.conv-row>\.conv-hover-cluster\.is-side-left\{left:8px/);
  // The old meatball-left-of-time overlay is gone.
  assert.doesNotMatch(css, /right:calc\(100% \+ 2px\)/);
  const geometry = /\b(?:width|height|min-width|min-height|margin[a-z-]*|padding[a-z-]*|display|flex[a-z-]*|grid[a-z-]*|gap|line-height|font-size|font-weight|letter-spacing)\s*:/;
  for (const m of css.matchAll(/([^{}]*\.conv-hover-cluster[^{}]*|[^{}]*\[data-hover-replaces-time\][^{}]*)\{([^}]*)\}/g)) {
    if (!/:hover|:focus|is-actions-open|is-quick-hot|is-quick-shown/.test(m[1])) continue;
    if (/\.conv-hover-cluster \.conv-/.test(m[1])) continue; // button sizing inside the pill, not row geometry
    assert.doesNotMatch(m[2], geometry, `${m[1].trim()} must not change geometry`);
  }
  assert.match(css, /\.conv-row:hover>\.conv-hover-cluster/);
  assert.match(css, /\.conv-row\.is-actions-open>\.conv-hover-cluster/);
  assert.match(css, /\.conv-hover-cluster \.conv-more\[data-row-action="more"\]:focus-visible/);
  assert.match(css, /\.conv-row:has\(\.name-rename\)>\.conv-hover-cluster,[^}]*\{opacity:0/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.conv-row>\.conv-hover-cluster/);
  // Editor preview: first row forced shown, time faded with it, same pill.
  assert.match(css, /\.tl-editor-preview \.conv-row\.is-quick-shown>\.conv-hover-cluster\{opacity:1/);
  const editor = read("components/ThreadRowEditor.tsx");
  assert.match(editor, /<RowQuickActions conversation=\{conversation\} more=\{<InertMore \/>\} inert \/>/);
  assert.match(editor, /title: "Left"/);
  assert.match(editor, /title: "Right"/);
  assert.match(editor, /Pill position/);
  assert.match(editor, /••• position/);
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

test("narrow rows: sender truncates before the status pill, never under it", () => {
  const css = read("index.css");
  // Sender always shrinkable (avatar-first layouts included).
  assert.match(css, /\.tl-sender \{[^}]*flex: 0 1 auto;/);
  assert.doesNotMatch(css, /flex: 0 0\.001 auto/);
  // Lane sides are display:contents: text flexes directly in the lane and
  // expands into available space; the spacer collapses before it truncates.
  assert.match(css, /\.tl-lane-side\{display:contents\}/);
  assert.match(css, /\.tl-spacer\{flex:1 1 0;min-width:0\}/);
  assert.doesNotMatch(css, /\.tl-sender\{max-width:140px\}/);
});

test("rows reserve no action rail; hover pill overlays instead", () => {
  const css = read("index.css");
  assert.match(css, /\.conv-row \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.doesNotMatch(css, /grid-template-columns: 10px minmax\(0, 1fr\)/);
  assert.doesNotMatch(css, /padding-right: 30px/);
  assert.doesNotMatch(css, /padding-right: 52px/);
  assert.match(css, /is-sidebar-closed \.conv-row>\.conv-hover-cluster\.is-side-right\{right:8px\}/);
});
