import assert from "node:assert/strict";
import test from "node:test";
import { aimApex, bridgeContains, bridgeTriangle, clampPointToBox, pointInTriangle, type MenuBox } from "./submenuTriangle.ts";

const trigger: MenuBox = { left: 0, top: 0, right: 100, bottom: 28, width: 100, height: 28 };
const submenu: MenuBox = { left: 120, top: 40, right: 320, bottom: 220, width: 200, height: 180 };

test("the bridge covers the diagonal into the submenu and not a straight move down", () => {
  const triangle = bridgeTriangle({ x: 90, y: 14 }, trigger, submenu);
  assert.deepEqual(triangle[1], { x: 120, y: 40 });
  assert.deepEqual(triangle[2], { x: 120, y: 220 });
  assert.equal(pointInTriangle({ x: 90, y: 14 }, ...triangle), true);
  assert.equal(pointInTriangle({ x: 118, y: 130 }, ...triangle), true);
  assert.equal(pointInTriangle({ x: 90, y: 80 }, ...triangle), false);
  assert.equal(pointInTriangle({ x: 200, y: 130 }, ...triangle), false);
});

test("a point that already left the row is judged from the row edge", () => {
  const apex = clampPointToBox({ x: 90, y: 80 }, trigger);
  const triangle = bridgeTriangle(apex, trigger, submenu);
  assert.deepEqual(apex, { x: 90, y: 28 });
  assert.equal(pointInTriangle({ x: 90, y: 80 }, ...triangle), false);
  assert.equal(pointInTriangle({ x: 110, y: 70 }, ...triangle), true);
});

test("aiming from inside the row keeps a diagonal exit on the bridge", () => {
  const exit = { x: 96, y: 36 };
  const aimed = bridgeTriangle(aimApex(exit, { x: 90, y: 14 }, trigger), trigger, submenu);
  assert.equal(pointInTriangle(exit, ...aimed), true);
  const clamped = bridgeTriangle(aimApex(exit, null, trigger), trigger, submenu);
  assert.equal(pointInTriangle(exit, ...clamped), false);
});

test("a tall folder keeps a diagonal from the row and the corridor beside it", () => {
  const row: MenuBox = { left: 200, top: 100, right: 420, bottom: 128, width: 220, height: 28 };
  const folder: MenuBox = { left: 416, top: 94, right: 668, bottom: 360, width: 252, height: 266 };
  const entered = { x: 240, y: 114 };
  assert.equal(bridgeContains({ x: 360, y: 200 }, entered, row, folder), true);
  assert.equal(bridgeContains({ x: 418, y: 114 }, { x: 400, y: 114 }, row, folder), true);
  assert.equal(bridgeContains({ x: 240, y: 200 }, entered, row, folder), false);
});

test("a submenu that opens to the left uses its right edge", () => {
  const flipped: MenuBox = { left: -220, top: 0, right: -8, bottom: 180, width: 212, height: 180 };
  const triangle = bridgeTriangle({ x: 10, y: 14 }, trigger, flipped);
  assert.equal(triangle[1].x, flipped.right);
  assert.equal(pointInTriangle({ x: 0, y: 40 }, ...triangle), true);
  assert.equal(pointInTriangle({ x: 40, y: 14 }, ...triangle), false);
});
