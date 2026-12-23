import assert from "node:assert/strict";
import test from "node:test";
import { googleConfig } from "./config.js";
import { buildAuthorizationURL, buildDriveFolderPickerURL } from "./oauthUrl.js";

const base = { clientID: "client", redirectURI: "http://127.0.0.1:1234/cb", state: "s", challenge: "c" };

test("sign-in asks for gmail, not pubsub", () => {
  const scopes = googleConfig.scopes;
  assert.ok(!scopes.some((scope) => scope.includes("pubsub")));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.modify"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.settings.basic"));
  const url = new URL(buildAuthorizationURL({ ...base, scopes }));
  assert.ok(!url.searchParams.get("scope")!.includes("pubsub"));
});

test("sign-in shows the account picker and keeps granted scopes", () => {
  const url = new URL(buildAuthorizationURL({ ...base, scopes: googleConfig.scopes }));
  assert.equal(url.searchParams.get("prompt"), "consent select_account");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("login_hint"), null);
});

test("incremental consent asks for the one scope, for the signed-in account", () => {
  const scope = "https://www.googleapis.com/auth/gmail.modify";
  const url = new URL(
    buildAuthorizationURL({ ...base, scopes: [scope], incremental: { loginHint: "me@example.com" } }),
  );
  assert.equal(url.searchParams.get("scope"), scope);
  assert.equal(url.searchParams.get("login_hint"), "me@example.com");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
});

test("the folder picker asks only for drive.file and opens in the browser flow", () => {
  const url = new URL(
    buildDriveFolderPickerURL({ ...base, loginHint: "me@example.com" }),
  );
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/drive.file");
  assert.equal(url.searchParams.get("include_granted_scopes"), null);
  assert.equal(url.searchParams.get("trigger_onepick"), "true");
  assert.equal(url.searchParams.get("allow_folder_selection"), "true");
  assert.equal(url.searchParams.get("mimetypes"), "application/vnd.google-apps.folder");
  assert.equal(url.searchParams.get("login_hint"), "me@example.com");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("access_type"), "online");
});
