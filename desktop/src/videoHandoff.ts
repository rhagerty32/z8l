/**
 * Tile-to-preview video morph. The same player box moves between the two rects,
 * so playback does not restart. No DOM here, so it runs under `node --test`.
 */

import type { Rect } from "./inlineImages.ts";

export function videoMorphKeyframes(from: Rect, to: Rect): Keyframe[] {
  const box = (rect: Rect): Keyframe => ({
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  return [box(from), box(to)];
}

export function rectsNear(a: Rect, b: Rect, slop = 1): boolean {
  return (
    Math.abs(a.left - b.left) < slop &&
    Math.abs(a.top - b.top) < slop &&
    Math.abs(a.width - b.width) < slop &&
    Math.abs(a.height - b.height) < slop
  );
}

export function rectFromBox(box: { left: number; top: number; width: number; height: number }): Rect {
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}
