import assert from "node:assert/strict";
import test from "node:test";
import { labelsAfterUntrash } from "./labelsAfterUntrash.js";

test("leaving Trash forces the folder the reader picked", () => {
  assert.deepEqual(labelsAfterUntrash("inbox"), { add: ["INBOX"], remove: ["SPAM"] });
  assert.deepEqual(labelsAfterUntrash("archive"), { add: [], remove: ["INBOX", "SPAM"] });
  assert.deepEqual(labelsAfterUntrash("spam"), { add: ["SPAM"], remove: ["INBOX"] });
  assert.equal(labelsAfterUntrash("sent"), null);
});
