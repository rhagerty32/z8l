export type MenuPoint = { x: number; y: number };

export type MenuBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

/** Triangle from the pointer to the edge of `to` that faces `from`. */
export function bridgeTriangle(pointer: MenuPoint, from: MenuBox, to: MenuBox): [MenuPoint, MenuPoint, MenuPoint] {
  const toOnRight = to.left + to.width / 2 >= from.left + from.width / 2;
  const x = toOnRight ? to.left : to.right;
  return [pointer, { x, y: to.top }, { x, y: to.bottom }];
}

export function pointInTriangle(p: MenuPoint, a: MenuPoint, b: MenuPoint, c: MenuPoint): boolean {
  const sign = (p1: MenuPoint, p2: MenuPoint, p3: MenuPoint) =>
    (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  const hasNeg = d1 < -0.5 || d2 < -0.5 || d3 < -0.5;
  const hasPos = d1 > 0.5 || d2 > 0.5 || d3 > 0.5;
  return !(hasNeg && hasPos);
}

export function boxContains(box: MenuBox, point: MenuPoint): boolean {
  return point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
}

/** Pull a point that has already left `box` back onto its edge, so the triangle apex stays on the row. */
export function clampPointToBox(point: MenuPoint, box: MenuBox): MenuPoint {
  return {
    x: Math.min(box.right, Math.max(box.left, point.x)),
    y: Math.min(box.bottom, Math.max(box.top, point.y)),
  };
}

/**
 * Apex for the bridge. Prefer the last point still inside `from` — the pointerleave
 * coordinate is already outside, and clamping it to the edge collapses the triangle.
 */
export function aimApex(point: MenuPoint, aim: MenuPoint | null, from: MenuBox): MenuPoint {
  if (aim && boxContains(from, aim)) return aim;
  return clampPointToBox(point, from);
}

function facingEdges(from: MenuBox, to: MenuBox): { toOnRight: boolean; fromX: number; toX: number } {
  const toOnRight = to.left + to.width / 2 >= from.left + from.width / 2;
  return {
    toOnRight,
    fromX: toOnRight ? from.right : from.left,
    toX: toOnRight ? to.left : to.right,
  };
}

/**
 * Safe path into a submenu. The triangle uses the entry point on the row, so it stays
 * wide while the pointer travels toward the folder. The corridor covers the full height
 * of a tall folder, from the row's facing edge to the submenu's facing edge.
 */
export function bridgeContains(point: MenuPoint, apex: MenuPoint, from: MenuBox, to: MenuBox): boolean {
  const { fromX, toX } = facingEdges(from, to);
  const top = { x: toX, y: to.top };
  const bottom = { x: toX, y: to.bottom };
  if (pointInTriangle(point, apex, top, bottom)) return true;
  const edgeTop = { x: fromX, y: from.top };
  const edgeBottom = { x: fromX, y: from.bottom };
  return (
    pointInTriangle(point, edgeTop, edgeBottom, bottom) || pointInTriangle(point, edgeTop, bottom, top)
  );
}
