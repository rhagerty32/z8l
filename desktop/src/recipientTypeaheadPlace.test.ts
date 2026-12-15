import assert from "node:assert/strict";
import test from "node:test";
import { placeRecipientTypeahead } from "./recipientTypeaheadPlace.ts";

const view = { width: 1200, height: 800 };

test("a field near the top of the window opens the list downward", () => {
  const place = placeRecipientTypeahead({ left: 80, top: 48, bottom: 80 }, view);
  assert.equal(place.above, false);
  assert.equal(place.top, 86);
  assert.equal(place.maxHeight, 320);
  assert.equal(place.left, 80);
});

test("a field near the bottom of the window opens the list upward", () => {
  const place = placeRecipientTypeahead({ left: 80, top: 720, bottom: 752 }, view);
  assert.equal(place.above, true);
  assert.equal(place.top, 714);
  assert.equal(place.maxHeight, 320);
});

test("the list height stays inside the space on the chosen side", () => {
  const place = placeRecipientTypeahead({ left: 40, top: 140, bottom: 172 }, view);
  assert.equal(place.above, false);
  assert.equal(place.maxHeight, 320);
  const tight = placeRecipientTypeahead({ left: 40, top: 100, bottom: 700 }, { width: 800, height: 760 });
  assert.equal(tight.above, true);
  assert.equal(tight.maxHeight, 86);
});

test("the list stays inside the right edge of the window", () => {
  const place = placeRecipientTypeahead({ left: 1100, top: 400, bottom: 432 }, view);
  assert.equal(place.left, 1200 - 8 - 340);
});
