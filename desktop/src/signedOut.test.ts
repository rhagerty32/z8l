import assert from "node:assert/strict";
import { showsMail } from "./signedOut.ts";
import test from "node:test";
import { isSignedOut } from "./signedOut.ts";


test("signed out only in the desktop app when nobody is signed in", () => {
  assert.equal(isSignedOut({ electron: true, google: null, uiPreview: false }), true);
  assert.equal(isSignedOut({ electron: true, google: { email: "cooper@example.com" }, uiPreview: false }), false);
});

test("no signed-out screen before main's first snapshot or in UI preview", () => {
  assert.equal(isSignedOut({ electron: false, google: null, uiPreview: false }), false);
  assert.equal(isSignedOut({ electron: true, google: null, uiPreview: true }), false);
});

test("mail shows exactly when a Google account is signed in", () => {
  assert.equal(showsMail({ google: { email: "cooper@example.com" } }), true);
  assert.equal(showsMail({ google: null }), false);
});
