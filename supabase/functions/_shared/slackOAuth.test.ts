import assert from "node:assert/strict";
import test from "node:test";
import { RelayError } from "./errors.ts";
import { handleSlackOAuth, SLACK_REDIRECT_URI } from "./slackOAuth.ts";

const SESSION = {
  ok: true,
  authed_user: { access_token: "xoxp-user", id: "U1" },
  team: { id: "T1", name: "Acme" },
};

function deps(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  return {
    clientId: "slack-id",
    clientSecret: "slack-secret",
    verifyUser: async (token: string) => {
      if (token !== "google") throw new RelayError(401, "Google rejected the token");
      return { email: "ryan@z8l.app" };
    },
    fetch: fetchImpl,
  };
}

test("slack exchange keeps the client secret and returns the user token", async () => {
  const calls: { url: string; body: string }[] = [];
  const response = await handleSlackOAuth(
    new Request("https://example.test/slack-oauth", {
      method: "POST",
      headers: { authorization: "Bearer google", "content-type": "application/json" },
      body: JSON.stringify({ code: "slack-code", redirect_uri: "https://evil.example/callback" }),
    }),
    deps(async (url, init) => {
      calls.push({ url, body: String(init?.body ?? "") });
      if (url.endsWith("/oauth.v2.access")) return new Response(JSON.stringify(SESSION));
      return new Response(JSON.stringify({ ok: true, user: "ryan", team: "Acme" }));
    }),
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { accessToken: string; userName: string };
  assert.equal(body.accessToken, "xoxp-user");
  assert.equal(body.userName, "ryan");
  const exchange = new URLSearchParams(calls[0]?.body);
  assert.equal(exchange.get("client_secret"), "slack-secret");
  assert.equal(exchange.get("redirect_uri"), SLACK_REDIRECT_URI);
  assert.equal(exchange.get("redirect_uri")?.includes("evil"), false);
});

test("slack exchange rejects a Google token that is not ours", async () => {
  const response = await handleSlackOAuth(
    new Request("https://example.test/slack-oauth", {
      method: "POST",
      headers: { authorization: "Bearer someone-else", "content-type": "application/json" },
      body: JSON.stringify({ code: "slack-code" }),
    }),
    deps(async () => {
      throw new Error("slack should not be called");
    }),
  );
  assert.equal(response.status, 401);
});
