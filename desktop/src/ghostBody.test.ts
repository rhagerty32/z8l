import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { COLOR_PRESETS, actionPalette, contrastRatio, hexToRgb } from "./colorTheme.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
});

const { GHOST_WORD_MS, reconcileGhostBody } = await import("./ghostBody.ts");

/** Manual timers: leaving nodes are removed only when the test fires them. */
function harness() {
  const body = document.createElement("div");
  body.className = "bubble-body is-html";
  document.body.appendChild(body);
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let layoutChanges = 0;
  const options = {
    schedule: (fn: () => void, ms: number) => {
      timers.push({ fn, ms });
    },
    onLayoutChange: () => {
      layoutChanges += 1;
    },
  };
  return {
    body,
    timers,
    options,
    get layoutChanges() {
      return layoutChanges;
    },
    fireTimers() {
      for (const timer of timers.splice(0)) timer.fn();
    },
    words: () =>
      Array.from(body.querySelectorAll("[data-ghost-word]")).map((el) => el.textContent),
    entering: () =>
      Array.from(body.querySelectorAll(".is-entering")).map((el) => el.textContent),
    leaving: () =>
      Array.from(body.querySelectorAll("[data-ghost-leaving]")).map((el) => el.textContent),
  };
}

test("first frame renders sent-message structure with words fading in", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>Hey — <strong>simulated</strong> typist here.</div>", h.options);
  assert.equal(h.body.className, "bubble-body is-html");
  assert.equal(h.body.textContent, "Hey — simulated typist here.");
  assert.deepEqual(h.words(), ["Hey", "—", "simulated", "typist", "here."]);
  assert.deepEqual(h.entering(), ["Hey", "—", "simulated", "typist", "here."]);
  // Rich structure survives: the strong element wraps its word span.
  assert.equal(h.body.querySelector("strong [data-ghost-word]")?.textContent, "simulated");
});

test("unchanged words keep their nodes and never re-animate", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>does it show up</div>", h.options);
  const before = Array.from(h.body.querySelectorAll("[data-ghost-word]"));
  reconcileGhostBody(h.body, "<div>does it show up as I talk</div>", h.options);
  const after = Array.from(h.body.querySelectorAll("[data-ghost-word]"));
  assert.equal(after.length, 7);
  for (let i = 0; i < before.length; i += 1) assert.equal(after[i], before[i]);
  assert.deepEqual(h.entering().slice(-3), ["as", "I", "talk"]);
  // Same frame again: a strict no-op, node for node.
  const snapshot = Array.from(h.body.querySelectorAll("*"));
  reconcileGhostBody(h.body, "<div>does it show up as I talk</div>", h.options);
  assert.deepEqual(Array.from(h.body.querySelectorAll("*")), snapshot);
  assert.equal(h.timers.length, 0);
});

test("partial word growth keeps the prefix node, only the suffix fades in", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>hell</div>", h.options);
  const word = h.body.querySelector("[data-ghost-word]")!;
  const prefixText = word.firstChild;
  reconcileGhostBody(h.body, "<div>hello</div>", h.options);
  assert.equal(h.body.querySelector("[data-ghost-word]"), word);
  assert.equal(word.firstChild, prefixText);
  assert.equal(prefixText?.textContent, "hell");
  const suffix = word.querySelector(".is-entering");
  assert.equal(suffix?.textContent, "o");
  assert.equal(word.textContent, "hello");
  assert.equal(h.leaving().length, 0);
  // Growing again appends another suffix; earlier nodes are untouched.
  reconcileGhostBody(h.body, "<div>hello!</div>", h.options);
  assert.equal(word.firstChild, prefixText);
  assert.equal(word.textContent, "hello!");
});

test("partial word shrink fades only the removed suffix, then removes it", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>hello there</div>", h.options);
  const word = h.body.querySelector("[data-ghost-word]")!;
  reconcileGhostBody(h.body, "<div>hell there</div>", h.options);
  assert.equal(h.body.querySelector("[data-ghost-word]"), word);
  assert.deepEqual(h.leaving(), ["o"]);
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0]!.ms, GHOST_WORD_MS);
  // Layout is held during the fade: the leaving suffix is still in the DOM.
  assert.equal(word.textContent, "hello");
  h.fireTimers();
  assert.equal(word.textContent, "hell");
  assert.equal(h.layoutChanges, 1);
});

test("deleted words fade out in place before layout slides", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>keep this line</div><div>and this one</div>", h.options);
  const firstLine = h.body.children[0];
  reconcileGhostBody(h.body, "<div>keep this line</div>", h.options);
  assert.equal(h.body.children[0], firstLine);
  // The deleted line is still present, marked leaving, holding its height.
  assert.equal(h.body.children.length, 2);
  assert.deepEqual(h.leaving(), ["and this one"]);
  assert.equal(h.timers[0]!.ms, 380);
  h.fireTimers();
  assert.equal(h.body.children.length, 1);
  assert.equal(h.body.textContent, "keep this line");
});

test("a replaced word crossfades: old leaves, new enters, neighbours keep nodes", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>send it to their team</div>", h.options);
  const before = Array.from(h.body.querySelectorAll("[data-ghost-word]"));
  reconcileGhostBody(h.body, "<div>send it to there team</div>", h.options);
  assert.deepEqual(h.leaving(), ["their"]);
  assert.ok(h.entering().includes("there"));
  const after = Array.from(
    h.body.querySelectorAll("[data-ghost-word]:not([data-ghost-leaving])"),
  );
  // send/it/to/team are the identical nodes; only the changed word is new.
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(after[2], before[2]);
  assert.equal(after[4], before[4]);
  h.fireTimers();
  assert.equal(h.body.textContent, "send it to there team");
});

test("appending lines and list items does not re-animate earlier structure", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>Second typist joining…</div><ul><li>rich text</li></ul>", h.options);
  const line = h.body.children[0];
  const list = h.body.children[1];
  const item = list?.children[0];
  reconcileGhostBody(
    h.body,
    "<div>Second typist joining…</div><ul><li>rich text</li><li>lists and links</li></ul>",
    h.options,
  );
  assert.equal(h.body.children[0], line);
  assert.equal(h.body.children[1], list);
  assert.equal(list?.children[0], item);
  assert.deepEqual(h.entering().slice(-3), ["lists", "and", "links"]);
});

test("reduced motion deletes immediately with no leaving layout hold", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>hello world</div>", { ...h.options, reducedMotion: true });
  reconcileGhostBody(h.body, "<div>hello</div>", { ...h.options, reducedMotion: true });
  assert.equal(h.body.textContent, "hello");
  assert.equal(h.leaving().length, 0);
  assert.equal(h.timers.length, 0);
});

test("clearing the draft fades the whole body out, then empties it", () => {
  const h = harness();
  reconcileGhostBody(h.body, "<div>draft text</div>", h.options);
  reconcileGhostBody(h.body, "", h.options);
  assert.deepEqual(h.leaving(), ["draft text"]);
  h.fireTimers();
  assert.equal(h.body.textContent, "");
  assert.equal(h.body.children.length, 0);
});

// --- CSS guards: exact sent layout, caret contrast, uniform spine ---

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");

function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `missing rule ${selector}`);
  return css.slice(at, css.indexOf("\n}", at + 1));
}

test("ghost has no smaller UI text, color, or transform overrides left", () => {
  assert.ok(!css.includes(".bubble-ghost-text"), "old ghost text class is gone");
  assert.ok(!css.includes("ghost-in"), "old ghost entry transform is gone");
  const ghost = rule(".bubble.is-ghost > .message-clamp");
  // Opacity is the only difference from a sent message.
  assert.match(ghost, /opacity:/);
  assert.doesNotMatch(ghost, /font-size|line-height|color:|transform/);
  const presence = rule(".typing-presence-item");
  assert.doesNotMatch(presence, /transform/);
});

test("ghost words fade and blur like dictation, in and out, at 380ms", () => {
  assert.match(rule(".bubble-ghost-word.is-entering"), /animation: bubble-ghost-word-in 380ms/);
  assert.match(rule(".bubble-ghost-word.is-leaving"), /animation: bubble-ghost-word-out 380ms/);
  const inAt = css.indexOf("@keyframes bubble-ghost-word-in");
  const inBlock = css.slice(inAt, css.indexOf("\n}\n", inAt));
  assert.match(inBlock, /opacity: 0/);
  assert.match(inBlock, /filter: blur\(4px\)/);
  const outAt = css.indexOf("@keyframes bubble-ghost-word-out");
  const outBlock = css.slice(outAt, css.indexOf("\n}\n", outAt));
  assert.match(outBlock, /opacity: 0/);
  assert.match(outBlock, /filter: blur\(4px\)/);
});

test("ghost caret is a zero-layout overlay in the contrast-corrected accent", () => {
  const caret = rule(".bubble-ghost-caret");
  assert.match(caret, /position: absolute/);
  assert.match(caret, /pointer-events: none/);
  // --action-text is the accent after actionPalette() contrast correction;
  // raw --accent is a pale pastel in several light catalog themes.
  assert.match(caret, /background: var\(--action-text\)/);
  assert.doesNotMatch(caret, /background: var\(--accent\)/);
});

test("caret accent clears 3:1 on the thread surface in every shipped theme", () => {
  // Thread surface per preset/scheme: full palettes carry their own;
  // catalog themes sit on white (light) or the 8%-lifted navigation (dark).
  const mixWhite = (hex: string, amount: number) => {
    const from = hexToRgb(hex)!;
    const channel = (value: number) =>
      Math.round(value * (1 - amount) + 255 * amount).toString(16).padStart(2, "0");
    return `#${channel(from.r)}${channel(from.g)}${channel(from.b)}`;
  };
  let worst = { ratio: Infinity, label: "" };
  for (const preset of COLOR_PRESETS) {
    for (const scheme of ["light", "dark"] as const) {
      const caret = actionPalette(preset[scheme].selected, scheme).text;
      const thread =
        preset.palettes?.[scheme].thread ??
        (scheme === "light" ? "#FFFFFF" : mixWhite(preset[scheme].navigation, 0.08));
      const ratio = contrastRatio(caret, thread);
      if (ratio < worst.ratio) worst = { ratio, label: `${preset.name} ${scheme}` };
      assert.ok(ratio >= 3, `${preset.name} ${scheme}: caret ${caret} on ${thread} is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.ok(worst.ratio >= 3, `worst caret contrast ${worst.label}: ${worst.ratio.toFixed(2)}:1`);
});

test("timeline spine is opaque so overlapping segments cannot darken", () => {
  const spine = rule(".bubble-spine");
  // Translucent paint double-darkens where a segment overlaps the next
  // row's segment to bridge the padding gap. Mixing against the thread
  // surface instead of transparent makes every overlap invisible.
  assert.match(spine, /background: color-mix\(in srgb, var\(--text-3\) 38%, var\(--bg-thread\)\)/);
  assert.doesNotMatch(spine, /background:[^;]*transparent/);
});

test("composer live-typing icon morphs waiting dots up into bars", () => {
  const dot = rule(".composer-live-typing .live-typing-icon i");
  // Waiting/paused: a 3px round dot on the baseline.
  assert.match(dot, /height: 3px/);
  assert.match(dot, /border-radius: 999px/);
  // The morph itself: height and radius transition, staggered per bar.
  assert.match(dot, /transition:[\s\S]*height 420ms/);
  assert.match(dot, /border-radius 420ms/);
  assert.match(css, /\.live-typing-icon i:nth-child\(2\) \{[^}]*transition-delay: 70ms/);
  assert.match(css, /\.live-typing-icon i:nth-child\(3\) \{[^}]*transition-delay: 140ms/);
  // Ready/streaming: bars at their ready heights, contrast-corrected accent.
  assert.match(css, /is-ready \.live-typing-icon i,\n\.composer-live-typing\.is-streaming \.live-typing-icon i \{\n  height: var\(--ready-h\)/);
  assert.match(rule(".composer-live-typing.is-streaming"), /var\(--action-text\)/);
  // Streaming dance is a transform from the baseline, so it can start and
  // stop without snapping the bar heights.
  const barsAt = css.indexOf("@keyframes live-typing-bars");
  const bars = css.slice(barsAt, css.indexOf("\n}\n", barsAt));
  assert.match(bars, /transform: scaleY\(1\)/);
  assert.match(bars, /transform: scaleY\(var\(--dance-max\)\)/);
  assert.doesNotMatch(bars, /height:/);
});
