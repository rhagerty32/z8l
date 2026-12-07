/**
 * Zoom math for the attachment preview: pinch scaling and keeping a point fixed on screen.
 * Kept free of React and the DOM so it can be tested directly.
 */

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;
/** Zoom step for the +/− buttons and keyboard shortcuts. */
export const ZOOM_STEP = 1.25;
/** How much one pixel of pinch (wheel deltaY) scales the zoom. */
export const PINCH_SPEED = 0.01;
/** Largest single wheel event we honor, so a mouse wheel notch with Ctrl stays near one button step. */
const MAX_PINCH_DELTA = 25;
const LINE_HEIGHT_PX = 16;

/** Clamp to the zoom limits. No rounding, so tiny pinch steps still add up. */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/** Wheel deltaY in pixels, whatever deltaMode the event used. */
export function wheelDeltaPixels(deltaY: number, deltaMode = 0, pageHeight = 800): number {
  if (deltaMode === 1) return deltaY * LINE_HEIGHT_PX;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}

/**
 * The zoom after one pinch (Ctrl+wheel) event. Proportional to how far the fingers moved:
 * negative deltaY zooms in. Opposite pinches of the same size cancel exactly.
 */
export function pinchZoom(current: number, deltaY: number, deltaMode = 0): number {
  const px = wheelDeltaPixels(deltaY, deltaMode);
  const delta = Math.max(-MAX_PINCH_DELTA, Math.min(MAX_PINCH_DELTA, px));
  return clampZoom(current * Math.exp(-delta * PINCH_SPEED));
}

export type ZoomAnchor = {
  /** The anchored point in unzoomed content coordinates. */
  contentX: number;
  contentY: number;
  /** Where that point sits on screen (client coordinates). */
  clientX: number;
  clientY: number;
};

type Box = { left: number; top: number };

/**
 * Capture which content point sits under (clientX, clientY), given the stage's on-screen
 * box at the zoom that is currently rendered.
 */
export function anchorAt(clientX: number, clientY: number, stageRect: Box, renderedZoom: number): ZoomAnchor {
  const z = renderedZoom > 0 ? renderedZoom : 1;
  return {
    contentX: (clientX - stageRect.left) / z,
    contentY: (clientY - stageRect.top) / z,
    clientX,
    clientY,
  };
}

/**
 * How far to scroll so the anchored content point lands back under its screen position,
 * given the stage's on-screen box after the new zoom rendered. Add the result to
 * scrollLeft/scrollTop; the browser clamps it, which keeps small (centered) content put.
 */
export function anchorScrollDelta(anchor: ZoomAnchor, stageRectAfter: Box, newZoom: number): { dx: number; dy: number } {
  return {
    dx: stageRectAfter.left + anchor.contentX * newZoom - anchor.clientX,
    dy: stageRectAfter.top + anchor.contentY * newZoom - anchor.clientY,
  };
}

/** Pinch events closer together than this belong to the same gesture. */
export const PINCH_GESTURE_GAP_MS = 200;

/** True when the cursor hasn't really moved from the anchor, so a gesture can keep it. */
export function isSameAnchorPoint(anchor: ZoomAnchor, clientX: number, clientY: number, tolerance = 2): boolean {
  return Math.abs(anchor.clientX - clientX) <= tolerance && Math.abs(anchor.clientY - clientY) <= tolerance;
}
