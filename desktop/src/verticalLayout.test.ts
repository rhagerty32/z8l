import assert from "node:assert/strict";
import test from "node:test";
import {
  autoSwitchPaused,
  clampLayoutBreakpoint,
  clampVerticalRatio,
  displayIsPortrait,
  ratioFromTopPx,
  readLayoutMode,
  splitLayoutVertical,
  topPxFromRatio,
  VERTICAL_LAYOUT,
  verticalLayoutOn,
} from "./verticalLayout.ts";

test("layout mode parsing accepts horizontal, vertical, and single", () => {
  assert.equal(readLayoutMode("horizontal"), "horizontal");
  assert.equal(readLayoutMode("vertical"), "vertical");
  assert.equal(readLayoutMode("single"), "single");
  assert.equal(readLayoutMode(undefined), "horizontal");
});

test("auto switch pauses while single pane is selected", () => {
  assert.equal(autoSwitchPaused("single"), true);
  assert.equal(autoSwitchPaused("horizontal"), false);
  assert.equal(autoSwitchPaused("vertical"), false);
});

test("single pane never uses the vertical split shell", () => {
  assert.equal(
    splitLayoutVertical("single", verticalLayoutOn({
      trigger: "display",
      manual: false,
      windowWidth: 900,
      breakpoint: 1200,
      portrait: true,
    })),
    false,
  );
});

test("a display is portrait when it is taller than it is wide", () => {
  assert.equal(displayIsPortrait({ width: 1080, height: 1920 }), true);
  assert.equal(displayIsPortrait({ width: 1440, height: 900 }), false);
  assert.equal(displayIsPortrait({ width: 1000, height: 1000 }), false);
});

test("auto follows the display, width uses the breakpoint, and shortcut stays put", () => {
  assert.equal(
    verticalLayoutOn({ trigger: "display", manual: false, windowWidth: 1600, breakpoint: 1200, portrait: true }),
    true,
  );
  assert.equal(
    verticalLayoutOn({ trigger: "display", manual: true, windowWidth: 800, breakpoint: 1200, portrait: false }),
    false,
  );
  assert.equal(
    verticalLayoutOn({ trigger: "width", manual: false, windowWidth: 1200, breakpoint: 1200, portrait: false }),
    true,
  );
  assert.equal(
    verticalLayoutOn({ trigger: "width", manual: false, windowWidth: 1201, breakpoint: 1200, portrait: true }),
    false,
  );
  assert.equal(
    verticalLayoutOn({ trigger: "manual", manual: true, windowWidth: 2000, breakpoint: 1200, portrait: false }),
    true,
  );
  assert.equal(
    verticalLayoutOn({ trigger: "manual", manual: false, windowWidth: 800, breakpoint: 1200, portrait: true }),
    false,
  );
});

test("the width breakpoint stays inside 800 to 2000", () => {
  assert.equal(clampLayoutBreakpoint(Number.NaN), VERTICAL_LAYOUT.breakpointDefault);
  assert.equal(clampLayoutBreakpoint(100), 800);
  assert.equal(clampLayoutBreakpoint(1080.4), 1080);
  assert.equal(clampLayoutBreakpoint(4000), 2000);
});

test("the split keeps its ratio until a pane would go under its minimum", () => {
  const band = 1080 + 8 + 1620;
  assert.equal(topPxFromRatio(0.4, band), Math.round(0.4 * (band - 8)));
  const cramped = VERTICAL_LAYOUT.topMin + VERTICAL_LAYOUT.threadMin + VERTICAL_LAYOUT.divider;
  assert.equal(topPxFromRatio(0.4, cramped), VERTICAL_LAYOUT.topMin);
  assert.equal(topPxFromRatio(0.9, cramped + 100), cramped + 100 - 8 - VERTICAL_LAYOUT.threadMin);
  assert.equal(topPxFromRatio(0.05, 2000), VERTICAL_LAYOUT.topMin);
});

test("a dragged top converts back into a ratio that still respects the minimums", () => {
  const band = 1600;
  const ratio = ratioFromTopPx(100, band);
  assert.equal(topPxFromRatio(ratio, band), VERTICAL_LAYOUT.topMin);
  const roomy = ratioFromTopPx(640, band);
  assert.ok(Math.abs(clampVerticalRatio(roomy, band) - 640 / (band - 8)) < 0.001);
});
