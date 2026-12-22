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
