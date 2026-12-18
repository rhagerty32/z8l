import assert from "node:assert/strict";
import test from "node:test";
import { friendlyLinearError, linearDraftTitle, nextLinearIndex } from "./linearKeys.ts";

test("arrow keys walk the issue list and wrap from nothing", () => {
  assert.equal(nextLinearIndex(-1, 1, 3), 0);
  assert.equal(nextLinearIndex(-1, -1, 3), 2);
  assert.equal(nextLinearIndex(0, -1, 3), 0);
  assert.equal(nextLinearIndex(2, 1, 3), 2);
  assert.equal(nextLinearIndex(0, 1, 0), -1);
});

test("a canceled sign-in is a short sentence", () => {
  const raw = "Error invoking remote method 'z8l:linear-connect': LinearAuthError: Linear sign-in was canceled.";
  assert.equal(friendlyLinearError(new Error(raw)), "Sign-in was canceled. Connect again when you are ready.");
});

test("a typed query becomes the new issue title", () => {
  assert.equal(linearDraftTitle("  login bug  ", "Re: hello"), "login bug");
  assert.equal(linearDraftTitle("", "Re: hello"), "Re: hello");
  assert.equal(linearDraftTitle("  ", ""), "Email thread");
});
