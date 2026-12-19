import assert from "node:assert/strict";
import test from "node:test";
import { bodyLikelyOverflows } from "./bodyOverflow.ts";

test("a short note stays open", () => {
  assert.equal(bodyLikelyOverflows({ body: "See you at 3." }), false);
  assert.equal(bodyLikelyOverflows({ body: "See you at 3." }, 440), false);
  assert.equal(bodyLikelyOverflows({ body: "See you at 3." }, null), false);
});

test("a long note and a message with a picture start clamped", () => {
  assert.equal(bodyLikelyOverflows({ body: "x".repeat(701) }, 140), true);
  assert.equal(bodyLikelyOverflows({ body: "x".repeat(701) }, 440), false);
  assert.equal(bodyLikelyOverflows({ body: "Hi", htmlBody: '<p>Hi</p><img src="cid:a">' }), true);
});

test("a short note inside a layout table stays open", () => {
  const body = "Hi Ryan - I just gave you a ring. I'll be in Utah and would love to meet.";
  assert.equal(bodyLikelyOverflows({ body, htmlBody: "<table><tr><td>" + body + "</td></tr></table>" }, 440), false);
});
