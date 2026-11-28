import assert from "node:assert/strict";
import test from "node:test";
import { googleConfig, PUBSUB_SCOPE, pushConfig } from "./config.js";
import { buildAuthorizationURL } from "./oauthUrl.js";

const base = { clientID: "client", redirectURI: "http://127.0.0.1:1234/cb", state: "s", challenge: "c" };

test("sign-in never asks for the pubsub scope, even with push names in the environment", () => {
  const saved = { t: process.env.GMAIL_PUSH_TOPIC, s: process.env.GMAIL_PUSH_SUBSCRIPTION };
  process.env.GMAIL_PUSH_TOPIC = "projects/my-z8l-project/topics/z8l-gmail";
  process.env.GMAIL_PUSH_SUBSCRIPTION = "projects/my-z8l-project/subscriptions/z8l-gmail-desktop";
  try {
    assert.ok(pushConfig.defaults(), "env names are only defaults");
    const scopes = googleConfig.scopes;
    assert.ok(!scopes.includes(PUBSUB_SCOPE));
    assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.modify"));
    const url = new URL(buildAuthorizationURL({ ...base, scopes }));
    assert.ok(!url.searchParams.get("scope")!.includes("pubsub"));
  } finally {
    if (saved.t === undefined) delete process.env.GMAIL_PUSH_TOPIC;
    else process.env.GMAIL_PUSH_TOPIC = saved.t;
    if (saved.s === undefined) delete process.env.GMAIL_PUSH_SUBSCRIPTION;
    else process.env.GMAIL_PUSH_SUBSCRIPTION = saved.s;
  }
});

test("sign-in shows the account picker and keeps granted scopes", () => {
  const url = new URL(buildAuthorizationURL({ ...base, scopes: googleConfig.scopes }));
  assert.equal(url.searchParams.get("prompt"), "consent select_account");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("login_hint"), null);
});

test("incremental consent asks for the one scope, for the signed-in account", () => {
  const url = new URL(
    buildAuthorizationURL({ ...base, scopes: [PUBSUB_SCOPE], incremental: { loginHint: "me@example.com" } }),
  );
  assert.equal(url.searchParams.get("scope"), PUBSUB_SCOPE);
  assert.equal(url.searchParams.get("login_hint"), "me@example.com");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
});
