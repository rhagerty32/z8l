import assert from "node:assert/strict";
import test from "node:test";
import { nextComposerField } from "./composerFields.ts";

test("tab walks To, open Cc and Bcc, subject, then the body", () => {
  const present = ["to", "cc", "bcc", "subject", "body"];
  assert.equal(nextComposerField(present, "to", 1), "cc");
  assert.equal(nextComposerField(present, "cc", 1), "bcc");
  assert.equal(nextComposerField(present, "bcc", 1), "subject");
  assert.equal(nextComposerField(present, "subject", 1), "body");
  assert.equal(nextComposerField(present, "body", 1), null);
});

test("closed Cc and Bcc are skipped, and shift-tab walks backward", () => {
  const present = ["to", "subject", "body"];
  assert.equal(nextComposerField(present, "to", 1), "subject");
  assert.equal(nextComposerField(present, "subject", 1), "body");
  assert.equal(nextComposerField(present, "body", -1), "subject");
  assert.equal(nextComposerField(present, "subject", -1), "to");
  assert.equal(nextComposerField(present, "to", -1), null);
});

test("a reply has no subject, so the body follows the last open recipient", () => {
  assert.equal(nextComposerField(["to", "body"], "to", 1), "body");
  assert.equal(nextComposerField(["to", "cc", "body"], "body", -1), "cc");
  assert.equal(nextComposerField(["to", "cc", "body"], "cc", -1), "to");
});
