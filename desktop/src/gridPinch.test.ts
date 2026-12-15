import assert from "node:assert/strict";
import test from "node:test";
import { nextGridZoom } from "./gridPinch.ts";

test("a pinch in grows the grid and a pinch out shrinks it", () => {
  const larger = nextGridZoom(1, -20, 0);
  const smaller = nextGridZoom(1, 20, 0);
  assert.ok(larger > 1);
  assert.ok(smaller < 1);
  assert.ok(nextGridZoom(2.5, -400, 0) <= 2.5);
  assert.ok(nextGridZoom(0.65, 400, 0) >= 0.65);
});
