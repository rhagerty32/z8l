import assert from "node:assert/strict";
import test from "node:test";
import { bodyLikelyOverflows } from "./bodyOverflow.ts";

test("a short note stays open", () => {
  assert.equal(bodyLikelyOverflows({ body: "See you at 3." }), false);
});

test("a long note and a message with a picture start clamped", () => {
  assert.equal(bodyLikelyOverflows({ body: "x".repeat(701) }), true);
  assert.equal(bodyLikelyOverflows({ body: "Hi", htmlBody: '<p>Hi</p><img src="cid:a">' }), true);
  assert.equal(bodyLikelyOverflows({ body: "Hi", htmlBody: "<table><tr><td>1</td></tr></table>" }), true);
});
