import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Composer-during-preview off keeps composer + peek visible in place but
 * under the preview scrim/modal (dimmed, inert), and centers the modal.
 * Guards the plumbing end to end: settings writes the pref, Thread reads
 * the same pref and applies the under class, CSS keeps the dock at its
 * resting z-index (below the scrim's 38) with pointer-events off and no
 * visibility/opacity hiding, reserve drops to the plain window margin.
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), "utf8");
const css = read("index.css").replace(/\/\*[\s\S]*?\*\//g, "");
const thread = read("components/Thread.tsx");
const settings = read("components/SettingsTheme.tsx");
const prefs = read("appPrefs.ts");

test("pref key, default, persist, and load all agree", () => {
  assert.match(prefs, /composerDuringPreview: "z8l\.composerDuringPreview"/);
  assert.match(prefs, /composerDuringPreview: true/);
  assert.match(prefs, /persistBool\(PREF_KEYS\.composerDuringPreview, next\.composerDuringPreview\)/);
  assert.match(prefs, /composerDuringPreview: readBool\(PREF_KEYS\.composerDuringPreview/);
});

test("settings switch writes the pref Thread reads", () => {
  assert.match(settings, /on=\{prefs\.composerDuringPreview\}/);
  assert.match(settings, /patchAppPrefs\(\{ composerDuringPreview: on \}\)/);
  assert.match(thread, /previewCount > 0 && !prefs\.composerDuringPreview/);
  assert.match(thread, /composer-dock is-preview-composer-under/);
});

test("under rule keeps dock below scrim, inert, visible; reserve centers modal", () => {
  const dock =
    css.match(
      /\.thread-pane\.is-preview-open > \.composer-dock\.is-preview-composer-under \{([^}]*)\}/,
    )?.[1] ?? "";
  // Resting z-index 5, below the docked scrim's 38: dimmed under it.
  assert.match(dock, /z-index: 5/);
  assert.match(dock, /pointer-events: none/);
  assert.doesNotMatch(dock, /visibility: hidden/);
  assert.doesNotMatch(dock, /opacity: 0/);
  assert.match(
    css,
    /\.composer-dock\.is-preview-composer-under > \* \{[^}]*pointer-events: none !important/,
  );
  assert.doesNotMatch(css, /is-preview-composer-hidden/);
  assert.match(thread, /previewCount > 0 && !prefs\.composerDuringPreview\s*\n?\s*\? 20/);
});
