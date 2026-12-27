import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TOAST_CORNER_GAP_PX,
  TOAST_OBSTACLE_SELECTOR,
  TOAST_STACK_MAX_WIDTH_PX,
  TOAST_STACK_MIN_HEIGHT_PX,
  toastCornerStyle,
} from "./toastPlacement.ts";

const srcRoot = dirname(fileURLToPath(import.meta.url));
const viewport = { width: 1280, height: 800 };

test("toasts sit in the lower-right corner of the window", () => {
  assert.deepEqual(toastCornerStyle([], viewport), { right: TOAST_CORNER_GAP_PX, bottom: TOAST_CORNER_GAP_PX });
});

test("an overlapping composer lifts the pile above it", () => {
  const composer = { top: 620, right: 1260, bottom: 784, left: 540 };
  const corner = toastCornerStyle([composer], viewport);
  assert.equal(corner.right, TOAST_CORNER_GAP_PX);
  assert.equal(corner.bottom, viewport.height - composer.top + TOAST_CORNER_GAP_PX);
  assert.ok(corner.bottom > TOAST_CORNER_GAP_PX);
});

test("a composer that does not share the corner leaves the pile put", () => {
  const composer = { top: 620, right: 720, bottom: 784, left: 200 };
  assert.deepEqual(toastCornerStyle([composer], viewport), { right: TOAST_CORNER_GAP_PX, bottom: TOAST_CORNER_GAP_PX });
});

test("a pill above a lifted composer is cleared on the next pass", () => {
  const composer = { top: 640, right: 1260, bottom: 784, left: 540 };
  const pill = { top: 600, right: 1240, bottom: 632, left: 1100 };
  const corner = toastCornerStyle([composer, pill], viewport);
  assert.equal(corner.bottom, viewport.height - pill.top + TOAST_CORNER_GAP_PX);
});

test("the pile stays on screen even if chrome fills the corner", () => {
  const huge = { top: 0, right: 1280, bottom: 800, left: 0 };
  const corner = toastCornerStyle([huge], viewport);
  assert.equal(corner.bottom, viewport.height - TOAST_STACK_MIN_HEIGHT_PX - TOAST_CORNER_GAP_PX);
});

test("the toast stack CSS pins the pile to the window corner", () => {
  const css = readFileSync(join(srcRoot, "index.css"), "utf8");
  assert.match(css, /\.action-toasts \{[\s\S]*?right:\s*var\(--toast-right/);
  assert.match(css, /\.action-toasts \{[\s\S]*?bottom:\s*var\(--toast-bottom/);
  assert.doesNotMatch(css, /--toast-left/);
  assert.doesNotMatch(css, /sidebar-toast-anchor/);
  assert.match(css, /transform-origin:\s*bottom right/);
});

test("ActionToasts measures lower-right chrome instead of the list pane", () => {
  const source = readFileSync(join(srcRoot, "components/ActionToasts.tsx"), "utf8");
  const sidebar = readFileSync(join(srcRoot, "components/Sidebar.tsx"), "utf8");
  assert.match(source, /toastCornerStyle/);
  assert.match(source, /TOAST_OBSTACLE_SELECTOR/);
  assert.doesNotMatch(source, /list-pane/);
  assert.doesNotMatch(source, /sidebar-toast-anchor/);
  assert.doesNotMatch(sidebar, /sidebar-toast-anchor/);
  assert.match(TOAST_OBSTACLE_SELECTOR, /composer-dock/);
  assert.equal(TOAST_STACK_MAX_WIDTH_PX, 360);
});
