import assert from "node:assert/strict";
import test from "node:test";
import { RelayError } from "./errors.ts";
import { handleLinearOAuth, LINEAR_REDIRECT_URI } from "./linearOAuth.ts";

function deps(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  return {
    clientId: "linear-id",
    clientSecret: "linear-secret",
    verifyUser: async (token: string) => {
      if (token !== "google") throw new RelayError(401, "Google rejected the token");
      return { email: "ryan@z8l.app" };
    },
    fetch: fetchImpl,
  };
}

test("linear exchange keeps the client secret and returns the user token", async () => {
  const calls: { url: string; body: string }[] = [];
  const response = await handleLinearOAuth(
    new Request("https://example.test/linear-oauth", {
      method: "POST",
      headers: { authorization: "Bearer google", "content-type": "application/json" },
      body: JSON.stringify({ code: "linear-code", redirect_uri: "https://evil.example/callback" }),
    }),
    deps(async (url, init) => {
      calls.push({ url, body: String(init?.body ?? "") });
      if (url.endsWith("/oauth/token")) return new Response(JSON.stringify({ access_token: "lin_token" }));
      return new Response(JSON.stringify({
        data: { viewer: { id: "u1", name: "Ryan", organization: { name: "Spot" } } },
      }));
    }),
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { accessToken: string; userName: string; organizationName: string };
  assert.equal(body.accessToken, "lin_token");
  assert.equal(body.userName, "Ryan");
  assert.equal(body.organizationName, "Spot");
  const exchange = new URLSearchParams(calls[0]?.body);
  assert.equal(exchange.get("client_secret"), "linear-secret");
  assert.equal(exchange.get("redirect_uri"), LINEAR_REDIRECT_URI);
  assert.equal(exchange.get("grant_type"), "authorization_code");
  assert.equal(exchange.get("redirect_uri")?.includes("evil"), false);
});

test("linear exchange rejects a Google token that is not ours", async () => {
  const response = await handleLinearOAuth(
    new Request("https://example.test/linear-oauth", {
      method: "POST",
      headers: { authorization: "Bearer someone-else", "content-type": "application/json" },
      body: JSON.stringify({ code: "linear-code" }),
    }),
    deps(async () => {
      throw new Error("linear should not be called");
    }),
  );
  assert.equal(response.status, 401);
});
