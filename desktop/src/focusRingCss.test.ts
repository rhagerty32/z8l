import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Static half of the focus guard. It runs in `npm test` (no display, no Electron). The other half,
 * scripts/focus-ring-guard.mjs, drives the real app and measures every focused ring against every clipping ancestor.
 *
 * Rule: a focus ring is drawn inside the control's own box. An outset ring (positive spread, no offset, no blur) is
 * painted outside the box, so any ancestor with overflow other than visible cuts it off. That is how the
 * "Filter settings" border lost its top and left edges.
 */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Rule = { selector: string; body: string };

function rules(text: string): Rule[] {
  const out: Rule[] = [];
  const walk = (src: string) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) break;
      const prelude = src.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (depth > 0 && j < src.length) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      const body = src.slice(open + 1, j - 1);
      if (prelude.startsWith("@")) {
        if (!prelude.startsWith("@keyframes") && !prelude.startsWith("@font-face")) walk(body);
      } else {
        out.push({ selector: prelude, body });
      }
      i = j;
    }
  };
  walk(text);
  return out;
}

function topLevelSplit(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

const FOCUS_SELECTOR = /:focus(?:-visible|-within)?\b|\.is-kb-focus|\.is-focused|\.is-selected/;

function outsetRings(body: string): string[] {
  const found: string[] = [];
  for (const decl of body.matchAll(/box-shadow\s*:\s*([^;]+);/g)) {
    for (const part of topLevelSplit(decl[1]!)) {
      if (/\binset\b/.test(part)) continue;
      const nums = part
        .replace(/(?:rgba?|hsla?|color-mix|color|oklab|oklch|lab|lch|var)\((?:[^()]|\([^()]*\))*\)/g, " ")
        .match(/-?\d*\.?\d+(?:px)?/g)
        ?.map((n) => Number.parseFloat(n));
      if (!nums || nums.length < 4) continue;
      const [x, y, blur, spread] = nums as [number, number, number, number];
      if (x === 0 && y === 0 && blur === 0 && spread > 0) found.push(part.trim());
    }
  }
  return found;
}

test("focus and selection rings are inset, never outset", () => {
  const bad: string[] = [];
  for (const { selector, body } of rules(css)) {
    if (!FOCUS_SELECTOR.test(selector) || selector.includes(".avatar-cluster")) continue; // avatar-cluster: a separator between overlapped avatars, not a ring
    for (const ring of outsetRings(body)) bad.push(`${selector.replace(/\s+/g, " ")} { box-shadow: ${ring} }`);
  }
  assert.deepEqual(bad, [], `Outset focus ring found. Use var(--focus-ring) (inset) so overflow cannot cut it:\n${bad.join("\n")}`);
});

test("focus outlines sit inside the box (non-positive offset)", () => {
  const bad: string[] = [];
  for (const { selector, body } of rules(css)) {
    if (!FOCUS_SELECTOR.test(selector)) continue;
    const outline = /(?:^|[;\s])outline\s*:\s*([^;]+);/.exec(body)?.[1]?.trim();
    if (!outline || /^(none|0|hidden)\b/.test(outline)) continue;
    const offset = /outline-offset\s*:\s*(-?[\d.]+)px/.exec(body)?.[1];
    if (offset === undefined || Number(offset) > 0) bad.push(`${selector.replace(/\s+/g, " ")} { outline: ${outline} }`);
  }
  assert.deepEqual(bad, [], `Outline focus ring without a negative outline-offset:\n${bad.join("\n")}`);
});

test("the shared focus token draws a visible inset ring", () => {
  assert.match(css, /--focus-ring:\s*inset 0 0 0 1\.5px var\(--focus-accent\)/);
});

test("the composer opts out of the focus ring", () => {
  assert.match(css, /\.composer-wrap,\s*\.compose-new \{\s*--focus-ring: none;/);
});

/**
 * Hints were removed on purpose ("the user is smart and will learn over time"). Keyboard chips may only render in the
 * screens whose job is showing or rebinding shortcuts.
 */
const KEYCAP_ALLOWED = new Set([
  "ShortcutHint.tsx", // the keycap components themselves
  "SettingsShortcuts.tsx", // Settings > Keyboard shortcuts: the rebinding list
  "SettingsLabels.tsx", // the label shortcut binder chip
  "KeyboardHelp.tsx", // the shortcut reference sheet
  "GoHint.tsx", // the go-to chooser: its keys are the choices
  "TodoToggle.tsx", // thread header To do pill: Figma shows the T keycap on the control
  "ActionToasts.tsx", // auto-remove toast: Undo shows ⌘Z beside the action
]);

test("shortcut hint chips only render on shortcut screens", () => {
  const dir = join(here, "components");
  const offenders: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".tsx"))) {
    if (KEYCAP_ALLOWED.has(file)) continue;
    const source = readFileSync(join(dir, file), "utf8");
    for (const m of source.matchAll(/<(ShortcutKeys|Keycaps|ShortcutAlternates|ShortcutHint|kbd)\b/g)) offenders.push(`${file}: <${m[1]}>`);
  }
  assert.deepEqual(offenders, [], `Visible shortcut hint added outside the allow-list:\n${offenders.join("\n")}`);
});
