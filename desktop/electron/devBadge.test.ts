import assert from "node:assert/strict";
import test from "node:test";
import { stampDevBadge } from "./devBadge.js";

test("the dev badge keeps the icon size and paints a mark in the corner", () => {
  const width = 64;
  const height = 64;
  const blank = Buffer.alloc(width * height * 4, 0);
  const stamped = stampDevBadge(blank, width, height);
  assert.equal(stamped.length, blank.length);
  assert.notDeepEqual(stamped, blank);
  const corner = ((height - 10) * width + (width - 10)) * 4;
  assert.equal(stamped[corner + 3] > 0, true);
  assert.equal(blank[corner + 3], 0);
});
