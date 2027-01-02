import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("canceling Google sign-in clears Waiting immediately and ignores a late snapshot", () => {
  const store = read("./store.ts");
  const cancel = store.slice(store.indexOf("cancelGoogle()"), store.indexOf("async disconnectGoogle()"));
  assert.match(cancel, /signingIn: false/);
  assert.match(cancel, /authError: authErrorAfterCancel\(authErrorBeforeSignIn, Boolean\(state\.google\)\)/);
  assert.match(store, /suppressCanceledSignIn/);
  assert.match(store, /boot\.seq < mailSeq/);
});

test("signing out closes Settings and returns to the welcome screen", () => {
  const store = read("./store.ts");
  const signOut = store.slice(store.indexOf("async disconnectGoogle()"), store.indexOf("async resync()"));
  assert.match(signOut, /settingsOpen: false/);
  const signedOut = store.slice(store.indexOf("if (!showsMail(boot))"), store.indexOf("const pendingMail = overlayPendingSends"));
  assert.match(signedOut, /settingsOpen: false/);
});

test("importing settings reloads the app window and asks in plain language", () => {
  const transfer = read("./components/SettingsTransfer.tsx");
  assert.match(transfer, /reloadApp/);
  assert.match(transfer, /setBusy\(null\)/);
  assert.doesNotMatch(transfer, /location\.reload/);
  const main = read("../electron/main.ts");
  assert.match(main, /Import these settings\?/);
  assert.match(main, /Your current settings will be replaced\. You'll stay signed in\./);
  assert.doesNotMatch(main, /Replace settings on this Mac/);
  assert.match(main, /z8l:reload-app/);
  assert.match(main, /rendererReachable/);
  assert.match(main, /rendererLoadedApp/);
});

test("resetting settings asks plainly and reloads the app window", () => {
  const transfer = read("./components/SettingsTransfer.tsx");
  assert.match(transfer, /Reset to default/);
  assert.match(transfer, /clearLocalSettings/);
  assert.match(transfer, /reloadApp/);
  assert.match(transfer, /finally \{\s*setBusy\(null\);/);
  const main = read("../electron/main.ts");
  assert.match(main, /message: "Reset settings"/);
  assert.match(main, /detail: "You'll stay signed in\."/);
  assert.doesNotMatch(main, /This restores the defaults/);
  assert.match(main, /z8l:reset-settings/);
});

test("a canceled loopback bind does not reopen the Google browser", () => {
  const oauth = read("../electron/oauth.ts");
  const wait = oauth.slice(oauth.indexOf("function waitForCode("), oauth.indexOf("function authorizationURL("));
  assert.match(wait, /args\.epoch !== signInEpoch/);
  assert.match(wait, /Sign-in was canceled/);
});
