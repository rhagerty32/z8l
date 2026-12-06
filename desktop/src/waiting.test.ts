import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeNoReplyNote } from "./waitingNote.ts";

test("a bare thanks is not waiting on a reply", () => {
  assert.equal(looksLikeNoReplyNote("Thank you"), true);
  assert.equal(looksLikeNoReplyNote("Thanks!"), true);
  assert.equal(looksLikeNoReplyNote("Sounds good"), true);
  assert.equal(looksLikeNoReplyNote("Got it."), true);
  assert.equal(looksLikeNoReplyNote("Perfect"), true);
});

test("a thanks with a signoff or a greeting is still just a thanks", () => {
  assert.equal(looksLikeNoReplyNote("Thanks!\n\nRyan"), true);
  assert.equal(looksLikeNoReplyNote("Hey Ryan,\n\nThank you.\n\nBest,\nRyan Hagerty"), true);
  assert.equal(looksLikeNoReplyNote("Thanks for the update."), true);
});

test("an ask stays waiting even when thanks is on the next line", () => {
  assert.equal(
    looksLikeNoReplyNote("Hey can you get me this thing sometime this week?\n\nThanks!"),
    false,
  );
  assert.equal(looksLikeNoReplyNote("Thanks, can you send the invoice?"), false);
  assert.equal(looksLikeNoReplyNote("Sounds good, let me know if anything changes"), false);
});

test("a longer note that happens to end in thanks still waits", () => {
  assert.equal(looksLikeNoReplyNote("I'll send the deck tomorrow.\n\nThanks!"), false);
});
