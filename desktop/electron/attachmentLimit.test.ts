import assert from "node:assert/strict";
import test from "node:test";
import { attachmentOverLimit, attachmentTooLargeMessage, MAX_ATTACHMENT_BYTES } from "./attachmentLimit.js";

test("20-25MB attachments are allowed; over 25MB gets a clear message", () => {
  assert.equal(attachmentOverLimit(22_000_000), false);
  assert.equal(attachmentOverLimit(MAX_ATTACHMENT_BYTES), false);
  assert.equal(attachmentOverLimit(MAX_ATTACHMENT_BYTES + 1), true);
  assert.equal(attachmentOverLimit(undefined), false);
  assert.match(attachmentTooLargeMessage("deck.pdf", 31_200_000), /deck\.pdf.*31\.2 MB.*25 MB/);
});
