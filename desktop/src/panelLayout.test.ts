import assert from "node:assert/strict";
import test from "node:test";
import { PANEL_LAYOUT, readPanelWidth, sidebarDragHides } from "./panelLayout.ts";

test("readPanelWidth uses the designed default when nothing is stored", () => {
  assert.equal(readPanelWidth(null, "sidebar"), PANEL_LAYOUT.sidebar.default);
  assert.equal(readPanelWidth(undefined, "conversationList"), PANEL_LAYOUT.conversationList.default);
  assert.equal(readPanelWidth("", "inspector"), PANEL_LAYOUT.inspector.default);
});

test("readPanelWidth keeps an explicit width and clamps the rest", () => {
  assert.equal(readPanelWidth("200", "conversationList"), 200);
  assert.equal(readPanelWidth(0, "sidebar"), PANEL_LAYOUT.sidebar.min);
  assert.equal(readPanelWidth("nope", "inspector"), PANEL_LAYOUT.inspector.default);
  assert.equal(readPanelWidth(900, "conversationList"), PANEL_LAYOUT.conversationList.max);
});

test("dragging the sidebar past its minimum width hides it", () => {
  assert.equal(sidebarDragHides(PANEL_LAYOUT.sidebar.min), false);
  assert.equal(sidebarDragHides(PANEL_LAYOUT.sidebar.min - 1), true);
  assert.equal(sidebarDragHides(PANEL_LAYOUT.sidebar.default), false);
});

test("the list opens wide enough to show a full subject", () => {
  assert.equal(PANEL_LAYOUT.conversationList.default, 360);
  assert.equal(readPanelWidth(null, "conversationList"), 360);
});

import { dragPanelWidth, resolveSidebarDragEnd } from "./panelLayout.ts";

const tightWindow = {
  windowWidth: 1100,
  sidebarWidth: 360,
  sidebarOpen: true,
  listWidth: 360,
  listOpen: true,
  inspectorWidth: 220,
  inspectorOpen: true,
  paneCount: 2,
};

test("narrowing a too-wide sidebar follows the pointer instead of snapping", () => {
  // Window-space clamp alone would force this well under 300 on first move.
  assert.equal(dragPanelWidth("sidebar", 355, 360, tightWindow), 355);
  assert.equal(dragPanelWidth("sidebar", 300, 360, tightWindow), 300);
  assert.equal(dragPanelWidth("sidebar", 200, 360, tightWindow), 200);
});

test("dragging below the minimum holds at the minimum, never closes mid-drag", () => {
  assert.equal(dragPanelWidth("sidebar", 167, 360, tightWindow), PANEL_LAYOUT.sidebar.min);
  assert.equal(dragPanelWidth("sidebar", 40, 360, tightWindow), PANEL_LAYOUT.sidebar.min);
  // Dragging back out resumes from the requested width.
  assert.equal(dragPanelWidth("sidebar", 240, 360, tightWindow), 240);
});

test("sidebar closes only when released below its minimum", () => {
  assert.deepEqual(resolveSidebarDragEnd(PANEL_LAYOUT.sidebar.min - 1), { action: "hide" });
  assert.deepEqual(resolveSidebarDragEnd(PANEL_LAYOUT.sidebar.min), {
    action: "resize",
    width: PANEL_LAYOUT.sidebar.min,
  });
  assert.deepEqual(resolveSidebarDragEnd(300), { action: "resize", width: 300 });
});

test("widening still respects the window clamp and never shrinks below the start", () => {
  const wide = dragPanelWidth("sidebar", 360, 216, tightWindow);
  assert.ok(wide >= 216 && wide <= 360);
  assert.equal(dragPanelWidth("sidebar", 230, 216, { ...tightWindow, windowWidth: 2400 }), 230);
});
