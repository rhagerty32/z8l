import assert from "node:assert/strict";
import test from "node:test";
import {
  PINCH_GESTURE_GAP_MS,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  anchorAt,
  anchorScrollDelta,
  clampZoom,
  isSameAnchorPoint,
  pinchZoom,
  wheelDeltaPixels,
  type ZoomAnchor,
} from "./previewZoom.ts";

/**
 * A small stand-in for the preview's scroll container: content is centered when it fits
 * and scrolls when it doesn't, and the browser clamps scroll offsets.
 */
class Viewport {
  scrollLeft = 0;
  scrollTop = 0;
  zoom = 1;
  readonly left = 100;
  readonly top = 50;
  readonly viewW: number;
  readonly viewH: number;
  readonly contentW: number;
  readonly contentH: number;
  constructor(viewW: number, viewH: number, contentW: number, contentH: number) {
    this.viewW = viewW;
    this.viewH = viewH;
    this.contentW = contentW;
    this.contentH = contentH;
  }

  stageRect() {
    const w = this.contentW * this.zoom;
    const h = this.contentH * this.zoom;
    return {
      left: w <= this.viewW ? this.left + (this.viewW - w) / 2 : this.left - this.scrollLeft,
      top: h <= this.viewH ? this.top + (this.viewH - h) / 2 : this.top - this.scrollTop,
    };
  }

  clampScroll() {
    const maxX = Math.max(0, this.contentW * this.zoom - this.viewW);
    const maxY = Math.max(0, this.contentH * this.zoom - this.viewH);
    this.scrollLeft = Math.min(maxX, Math.max(0, this.scrollLeft));
    this.scrollTop = Math.min(maxY, Math.max(0, this.scrollTop));
  }

  /** Where a content point is on screen right now. */
  screenOf(contentX: number, contentY: number) {
    const rect = this.stageRect();
    return { x: rect.left + contentX * this.zoom, y: rect.top + contentY * this.zoom };
  }

  /** Same steps as the component: anchor, render the new zoom, then correct scroll. */
  zoomAround(next: number, clientX: number, clientY: number, held?: ZoomAnchor) {
    const anchor = held ?? anchorAt(clientX, clientY, this.stageRect(), this.zoom);
    this.zoom = clampZoom(next);
    this.clampScroll();
    const { dx, dy } = anchorScrollDelta(anchor, this.stageRect(), this.zoom);
    this.scrollLeft += dx;
    this.scrollTop += dy;
    this.clampScroll();
    return anchor;
  }

  center() {
    return { x: this.left + this.viewW / 2, y: this.top + this.viewH / 2 };
  }
}

const close = (actual: number, expected: number, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≉ ${expected}`);

test("pinch steps scale with the gesture instead of a fixed 8%", () => {
  close(pinchZoom(1, -1), Math.exp(0.01));
  close(pinchZoom(1, -10), Math.exp(0.1));
  assert.ok(pinchZoom(1, -1) < pinchZoom(1, -10));
  assert.ok(pinchZoom(1, 5) < 1);
  assert.equal(pinchZoom(1, 0), 1);
});

test("tiny pinch events still move the zoom (no rounding to whole percents)", () => {
  let zoom = 1;
  for (let i = 0; i < 20; i += 1) zoom = pinchZoom(zoom, -0.3);
  close(zoom, Math.exp(0.06));
  assert.notEqual(pinchZoom(1, -0.2), 1);
});

test("equal pinches in and out cancel exactly", () => {
  let zoom = 1.3;
  const deltas = [-4, -7.5, -1, -12, -3];
  for (const d of deltas) zoom = pinchZoom(zoom, d);
  for (const d of deltas.slice().reverse()) zoom = pinchZoom(zoom, -d);
  close(zoom, 1.3, 1e-9);
});

test("a Ctrl+mouse-wheel notch stays near one button step", () => {
  const notchIn = pinchZoom(1, -100);
  const notchLines = pinchZoom(1, -3, 1);
  assert.ok(notchIn > 1.2 && notchIn < 1.35, String(notchIn));
  close(notchLines, notchIn);
  assert.equal(wheelDeltaPixels(2, 1), 32);
  assert.equal(wheelDeltaPixels(1, 2, 600), 600);
});

test("zoom limits are unchanged", () => {
  assert.equal(ZOOM_MIN, 0.5);
  assert.equal(ZOOM_MAX, 4);
  assert.equal(clampZoom(9), ZOOM_MAX);
  assert.equal(clampZoom(0.1), ZOOM_MIN);
  assert.equal(clampZoom(Number.NaN), 1);
  let zoom = 1;
  for (let i = 0; i < 500; i += 1) zoom = pinchZoom(zoom, -20);
  assert.equal(zoom, ZOOM_MAX);
  for (let i = 0; i < 500; i += 1) zoom = pinchZoom(zoom, 20);
  assert.equal(zoom, ZOOM_MIN);
});

test("pinching on a corner of a large image keeps that corner under the cursor", () => {
  const view = new Viewport(800, 600, 2000, 1500);
  view.scrollLeft = 1200;
  view.scrollTop = 900;
  // Bottom-right area of the visible view, near the image's bottom-right corner.
  const cursor = { x: view.left + 780, y: view.top + 590 };
  const before = anchorAt(cursor.x, cursor.y, view.stageRect(), view.zoom);
  for (let i = 0; i < 30; i += 1) {
    view.zoomAround(pinchZoom(view.zoom, -3), cursor.x, cursor.y);
    const at = view.screenOf(before.contentX, before.contentY);
    close(at.x, cursor.x, 1e-6);
    close(at.y, cursor.y, 1e-6);
  }
  assert.ok(view.zoom > 2);
});

test("pinching on the top-left corner keeps it put too", () => {
  const view = new Viewport(800, 600, 2000, 1500);
  const cursor = { x: view.left + 10, y: view.top + 10 };
  const point = anchorAt(cursor.x, cursor.y, view.stageRect(), view.zoom);
  view.zoomAround(2.5, cursor.x, cursor.y);
  const at = view.screenOf(point.contentX, point.contentY);
  close(at.x, cursor.x);
  close(at.y, cursor.y);
});

test("pinch in then out lands back where you started", () => {
  const view = new Viewport(800, 600, 1600, 2400);
  view.scrollLeft = 300;
  view.scrollTop = 700;
  const cursor = { x: view.left + 420, y: view.top + 260 };
  const deltas = [-2, -5, -9, -6, -3, -1];
  for (const d of deltas) view.zoomAround(pinchZoom(view.zoom, d), cursor.x, cursor.y);
  assert.ok(view.zoom > 1.2);
  for (const d of deltas.slice().reverse()) view.zoomAround(pinchZoom(view.zoom, -d), cursor.x, cursor.y);
  close(view.zoom, 1, 1e-9);
  close(view.scrollLeft, 300, 1e-6);
  close(view.scrollTop, 700, 1e-6);
});

test("small images that fit stay centered while zooming out", () => {
  const view = new Viewport(800, 600, 400, 300);
  const cursor = { x: view.left + 250, y: view.top + 200 };
  for (let i = 0; i < 20; i += 1) {
    view.zoomAround(pinchZoom(view.zoom, 4), cursor.x, cursor.y);
    const rect = view.stageRect();
    close(rect.left - view.left, (800 - 400 * view.zoom) / 2);
    close(rect.top - view.top, (600 - 300 * view.zoom) / 2);
    assert.equal(view.scrollLeft, 0);
    assert.equal(view.scrollTop, 0);
  }
  assert.equal(view.zoom, ZOOM_MIN);
});

test("zooming a small image past the view follows the cursor once it overflows", () => {
  const view = new Viewport(800, 600, 400, 300);
  const cursor = { x: view.left + 300, y: view.top + 250 };
  view.zoomAround(4, cursor.x, cursor.y);
  // The point under the cursor at fit size is the content point we expect to still be there.
  const rectAtOne = { left: view.left + 200, top: view.top + 150 };
  const point = anchorAt(cursor.x, cursor.y, rectAtOne, 1);
  const at = view.screenOf(point.contentX, point.contentY);
  close(at.x, cursor.x);
  close(at.y, cursor.y);
});

test("multi-page PDFs: a point on a lower page stays put", () => {
  // Four letter pages stacked, about 816 x 4224 at 100%.
  const view = new Viewport(816, 700, 816, 4224);
  view.scrollTop = 2400;
  const cursor = { x: view.left + 500, y: view.top + 350 };
  const point = anchorAt(cursor.x, cursor.y, view.stageRect(), view.zoom);
  assert.ok(point.contentY > 2112, "anchor is on page 3");
  for (let i = 0; i < 25; i += 1) view.zoomAround(pinchZoom(view.zoom, -4), cursor.x, cursor.y);
  const at = view.screenOf(point.contentX, point.contentY);
  close(at.x, cursor.x, 1e-6);
  close(at.y, cursor.y, 1e-6);
});

test("buttons and shortcuts zoom around the center of the view", () => {
  const view = new Viewport(800, 600, 2000, 1500);
  view.scrollLeft = 500;
  view.scrollTop = 400;
  const c = view.center();
  const point = anchorAt(c.x, c.y, view.stageRect(), view.zoom);
  view.zoomAround(view.zoom * ZOOM_STEP, c.x, c.y);
  close(view.zoom, 1.25);
  let at = view.screenOf(point.contentX, point.contentY);
  close(at.x, c.x);
  close(at.y, c.y);
  view.zoomAround(view.zoom / ZOOM_STEP, c.x, c.y);
  close(view.zoom, 1);
  at = view.screenOf(point.contentX, point.contentY);
  close(at.x, c.x);
  close(at.y, c.y);
  close(view.scrollLeft, 500);
  close(view.scrollTop, 400);
});

test("a held gesture anchor doesn't creep when scroll snaps to whole pixels", () => {
  const view = new Viewport(800, 600, 2000, 1500);
  view.scrollLeft = 600;
  view.scrollTop = 500;
  const cursor = { x: view.left + 333.3, y: view.top + 222.7 };
  const start = anchorAt(cursor.x, cursor.y, view.stageRect(), view.zoom);
  let held: ZoomAnchor | undefined;
  for (let i = 0; i < 120; i += 1) {
    held = view.zoomAround(pinchZoom(view.zoom, i < 60 ? -1.5 : 1.5), cursor.x, cursor.y, held);
    view.scrollLeft = Math.round(view.scrollLeft);
    view.scrollTop = Math.round(view.scrollTop);
  }
  const at = view.screenOf(start.contentX, start.contentY);
  assert.ok(Math.abs(at.x - cursor.x) <= 0.5 && Math.abs(at.y - cursor.y) <= 0.5, JSON.stringify(at));
});

test("gesture anchors only hold while the cursor stays put", () => {
  const anchor = anchorAt(300, 200, { left: 100, top: 50 }, 1);
  assert.ok(isSameAnchorPoint(anchor, 301, 199));
  assert.ok(!isSameAnchorPoint(anchor, 310, 200));
  assert.ok(PINCH_GESTURE_GAP_MS > 0);
});
