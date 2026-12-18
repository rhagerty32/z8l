import assert from "node:assert/strict";
import test from "node:test";
import { linearThreadFile } from "./linearThreadFile.ts";

test("a thread becomes one markdown file", () => {
  const file = linearThreadFile({
    subject: "Fw: Parking receipt",
    participants: ["ada@spot.test"],
    messages: [{ from: "ada@spot.test", sentAt: "Dec 17", text: "The gate code is 2214." }],
  });
  assert.equal(file.filename, "fw-parking-receipt.md");
  assert.match(file.markdown, /^# Fw: Parking receipt/);
  assert.match(file.markdown, /ada@spot\.test/);
  assert.match(file.markdown, /The gate code is 2214\./);
  assert.equal(file.markdown.includes("](http"), false);
});
