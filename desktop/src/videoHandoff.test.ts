import assert from "node:assert/strict";
import test from "node:test";
import { rectsNear, videoMorphKeyframes } from "./videoHandoff.ts";

test("video morph keyframes move the live box from the tile to the preview", () => {
  const from = { left: 40, top: 80, width: 240, height: 135 };
  const to = { left: 200, top: 120, width: 720, height: 405 };
  assert.deepEqual(videoMorphKeyframes(from, to), [
    { left: "40px", top: "80px", width: "240px", height: "135px" },
    { left: "200px", top: "120px", width: "720px", height: "405px" },
  ]);
});

test("near rects skip a pointless morph", () => {
  const rect = { left: 10, top: 20, width: 100, height: 56 };
  assert.equal(rectsNear(rect, { ...rect, left: 10.4 }), true);
  assert.equal(rectsNear(rect, { ...rect, width: 140 }), false);
});
