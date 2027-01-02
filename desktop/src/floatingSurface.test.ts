import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * One floating surface (#153): every toast, tooltip, popover, menu, and
 * dropdown paints from the shared --surface-float tokens, which derive
 * from --bg-elev/--text/--border/--shadow-popover. Those base tokens are
 * what the app's resolved light/dark mode switches (data-theme, or the
 * system scheme when unset) and what custom-theme palettes override, so
 * floating surfaces follow the app setting — hardcoded dark in z8l is
 * dark even when macOS is light, and vice versa. The Stats InfoTip used
 * to invert --text/--bg and rendered white in dark mode while the
 * heatmap tip next to it was dark; this pins the unified surface.
 */
const srcRoot = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(srcRoot, "index.css"), "utf8");

/** Inventory: floating surfaces covered by the canonical rule. Surfaces
 *  that reuse one of these classes (action picker and send-later reuse
 *  .menu, mentions reuse .slash-menu, hidden popover reuses
 *  .person-popover, Linear/GHL reuse .slack-send-popover, TickTick
 *  reuses .sched-cal-popover) inherit the same surface. */
const SURFACES = [
  ".action-toast",
  ".menu",
  ".slash-menu",
  ".recipient-typeahead",
  ".reply-mode-popover",
  ".snooze-popover",
  ".sched-cal-popover",
  ".person-popover",
  ".thread-face-tip",
  ".rc-pop",
  ".mention-tip",
  ".menu-note-tip",
  ".settings-help-tip",
  ".sidebar-sync-tip",
  ".stats-tip",
  ".info-tip",
  ".composer-size-popover",
  ".composer-color-popover",
  ".composer-link-popover",
  ".composer-hubspot-popover",
  ".slack-send-popover",
  ".review-popover",
  ".review-field-menu",
  ".review-suggest",
  ".rw-menu",
  ".rw-suggest",
  ".rw-zone-pop",
  ".label-color-picker",
  ".react-picker",
  ".drive-access-popover",
  ".raw-headers-popover-card",
  ".sig-add-pop",
  ".sig-mark-chip",
  ".go-hint",
  ".thread-find-bar",
  ".account-drive-menu",
  ".video-player-peek",
  ".video-player-speed-menu",
  ".video-player-volume-pop",
  '[data-slot="tooltip-content"]',
];

/** Modals share the surface colors, keep the deeper modal shadow. */
const MODALS = [
  ".command-palette",
  ".keyboard-help",
  ".attach-preview-card",
  ".theme-hex-picker",
  ".grok-bot-modal",
  ".settings-modal",
  ".telemetry-modal",
  ".theme-editor-modal",
  ".drive-folder-modal",
  ".filter-delete-card",
];

function canonicalBlocks(): string[] {
  const at = css.indexOf("One floating surface (#153)");
  assert.notEqual(at, -1, "canonical floating-surface rule is missing");
  return [...css.slice(at).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => `${m[1]} {${m[2]}}`);
}

test("surface tokens derive from the resolved-mode base tokens", () => {
  assert.match(css, /--surface-float:\s*var\(--bg-elev\);/);
  assert.match(css, /--surface-float-fg:\s*var\(--text\);/);
  assert.match(css, /--surface-float-border:\s*color-mix\(in srgb, var\(--border\) 80%, var\(--text\) 8%\);/);
  assert.match(css, /--surface-float-shadow:\s*var\(--shadow-popover\);/);
  assert.match(css, /--surface-float-hover:\s*var\(--point\);/);
  // Defined once, not per color scheme: a prefers-color-scheme copy would
  // bypass the app's hardcoded light/dark setting.
  assert.equal(css.match(/--surface-float:/g)?.length, 1);
});

test("every inventoried floating surface paints from the shared tokens", () => {
  const blocks = canonicalBlocks();
  const colors = blocks.find((b) => b.includes("background: var(--surface-float);"));
  const shadow = blocks.find((b) => b.includes("box-shadow: var(--surface-float-shadow);"));
  assert.ok(colors, "canonical surface color rule missing");
  assert.ok(shadow, "canonical surface shadow rule missing");
  assert.match(colors, /color: var\(--surface-float-fg\);/);
  assert.match(colors, /border-color: var\(--surface-float-border\);/);
  const listed = (block: string, surface: string) =>
    block.split("\n").some((line) => { const t = line.trim().replace(/\s+/g, " "); return t === `${surface},` || t === `${surface} {`; });
  for (const surface of [...SURFACES, ...MODALS]) {
    assert.ok(listed(colors, surface), `${surface} not in surface colors`);
  }
  for (const surface of SURFACES) {
    assert.ok(listed(shadow, surface), `${surface} not in surface shadow`);
  }
});

test("no floating surface inverts or hardcodes its colors", () => {
  const infoTip = readFileSync(join(srcRoot, "components/InfoTip.tsx"), "utf8");
  assert.match(infoTip, /background: "var\(--surface-float\)"/);
  assert.match(infoTip, /color: "var\(--surface-float-fg\)"/);
  assert.doesNotMatch(infoTip, /background: "var\(--text\)"/);

  const uiTooltip = readFileSync(join(srcRoot, "components/ui/tooltip.tsx"), "utf8");
  assert.match(uiTooltip, /bg-\(--surface-float\)/);
  assert.doesNotMatch(uiTooltip, /bg-foreground|text-background/);

  // Former hardcoded outliers: account-drive menu and video menus.
  // (The hero play button and HUD shade over the video itself are media
  // chrome, not floating surfaces, and stay dark-on-video.)
  assert.doesNotMatch(css, /#1c1c1d|#0f1419|rgba\(15, 20, 25, 0\.9/);
  assert.doesNotMatch(css, /\.account-drive-menu-item\.is-on \{\s*background: #/);
});

test("Stats info tip and heatmap tip share the surface", () => {
  // Both are in the canonical inventory, so "Windows end today…" can no
  // longer render white in dark mode next to a dark heatmap tip.
  assert.ok(SURFACES.includes(".info-tip"));
  assert.ok(SURFACES.includes(".stats-tip"));
  const stats = readFileSync(join(srcRoot, "components/SettingsStats.tsx"), "utf8");
  assert.match(stats, /Windows end today\. Replies count as separate messages\./);
});
