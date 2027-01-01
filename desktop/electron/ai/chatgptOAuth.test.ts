import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  SIWC,
  buildAuthorizeUrl,
  createPkce,
  DOCUMENTED_DISCOVERY,
  hasPlanUsage,
  parseCallback,
  parseScopes,
} from "./chatgptOAuth.js";
import { verifyIdToken } from "./chatgptJwt.js";
import { completeChatGpt, mapChatGptError, pickDefaultModels } from "./chatgptResponses.js";
import { signInWithChatGpt, type ChatGptRecord } from "./chatgptSignIn.js";
import type { AiFetch } from "./http.js";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk = publicKey.export({ format: "jwk" });

function signJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const signature = crypto.sign("sha256", Buffer.from(data), privateKey).toString("base64url");
  return `${data}.${signature}`;
}

test("first-time authorize URL uses dynamic_agent_client and plan-usage scopes", () => {
  const pkce = createPkce();
  const url = new URL(
    buildAuthorizeUrl({
      endpoints: DOCUMENTED_DISCOVERY,
      redirectUri: "http://127.0.0.1:1455/auth/callback",
      pkce,
      hostId: "urn:uuid:11111111-1111-4111-8111-111111111111",
    }),
  );
  assert.equal(url.origin, "https://auth.openai.com");
  assert.equal(url.pathname, "/api/accounts/authorize");
  assert.equal(url.searchParams.get("client_id"), "dynamic_agent_client");
  assert.equal(url.searchParams.get("agent_name_hint"), "z8l");
  assert.equal(url.searchParams.get("resource"), "https://api.openai.com/v1");
  assert.equal(
    url.searchParams.get("scope"),
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
  );
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:1455/auth/callback");
  assert.equal(url.searchParams.has("id_token_hint"), false);
});

test("returning authorize URL reuses the issued client id and omits agent_name_hint", () => {
  const pkce = createPkce();
  const url = new URL(
    buildAuthorizeUrl({
      endpoints: DOCUMENTED_DISCOVERY,
      redirectUri: "http://127.0.0.1:54321/auth/callback",
      pkce,
      hostId: "urn:uuid:11111111-1111-4111-8111-111111111111",
      clientId: "oaiapp_saved",
      email: "you@example.com",
      idTokenHint: "expired-id-token",
      forceConsent: true,
    }),
  );
  assert.equal(url.searchParams.get("client_id"), "oaiapp_saved");
  assert.equal(url.searchParams.get("agent_name_hint"), null);
  assert.equal(url.searchParams.get("login_hint"), "you@example.com");
  assert.equal(url.searchParams.get("prompt"), "consent");
});

test("access_denied does not look like a code to exchange", () => {
  const url = new URL("http://127.0.0.1:1/auth/callback?error=access_denied&state=abc");
  assert.throws(() => parseCallback(url, "abc"), /plan use isn’t enabled/i);
});

test("ID token verification checks issuer, audience, nonce, and signature", async () => {
  const now = Math.floor(Date.now() / 1000);
  const token = signJwt({
    iss: SIWC.issuer,
    aud: "oaiapp_test",
    sub: "user_1",
    email: "you@example.com",
    nonce: "abc",
    iat: now,
    exp: now + 3600,
  });
  const identity = await verifyIdToken({
    token,
    audience: "oaiapp_test",
    nonce: "abc",
    issuer: SIWC.issuer,
    jwks: { keys: [publicJwk] },
  });
  assert.equal(identity.sub, "user_1");
  assert.equal(identity.email, "you@example.com");
  await assert.rejects(
    () =>
      verifyIdToken({
        token,
        audience: "oaiapp_test",
        nonce: "nope",
        issuer: SIWC.issuer,
        jwks: { keys: [publicJwk] },
      }),
    /could not be verified/i,
  );
});

test("plan-usage scope is required; an ID token is not enough", () => {
  assert.equal(hasPlanUsage(parseScopes("openid profile email")), false);
  assert.equal(hasPlanUsage(parseScopes("openid+profile+email+offline_access+resource.invoke+chatgpt.tokens.use.direct")), true);
});

test("Responses requests stream with store false and instructions", async () => {
  let body = "";
  const fetchImpl: AiFetch = async (_url, init) => {
    body = String(init?.body ?? "");
    const sse = [
      'data: {"type":"response.output_text.delta","delta":"{\\"kind\\":\\"thanks\\",\\"body\\":\\"ok\\",\\"signOff\\":\\"\\"}"}',
      "",
      'data: {"type":"response.completed","response":{}}',
      "",
    ].join("\n");
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const text = await completeChatGpt({
    accessToken: "tok_test",
    model: "gpt-5.2-mini",
    prompt: "synthetic",
    mode: "suggest",
    fetchImpl,
  });
  const parsed = JSON.parse(body) as Record<string, unknown>;
  assert.equal(parsed.store, false);
  assert.equal(parsed.stream, true);
  assert.equal("temperature" in parsed, false);
  assert.equal(typeof parsed.instructions, "string");
  assert.match(text, /ok/);
});

test("usage-limit errors become a friendly code", () => {
  const error = mapChatGptError(429, JSON.stringify({ error: { code: "subscription_sharing_usage_limit_exceeded" } }), "subscription_sharing_usage_limit_exceeded");
  assert.equal(error.code, "usage_limit");
  const ineligible = mapChatGptError(403, "", "subscription_sharing_user_not_eligible");
  assert.equal(ineligible.code, "not_eligible");
});

test("fast default models prefer mini slugs", () => {
  const picked = pickDefaultModels([
    { slug: "gpt-5.2", display_name: "GPT", visibility: "list" },
    { slug: "gpt-5.2-mini", display_name: "Mini", visibility: "list" },
  ]);
  assert.equal(picked.model, "gpt-5.2");
  assert.equal(picked.autocompleteModel, "gpt-5.2-mini");
});

test("sign-in exchanges the loopback code and stores tokens only after success", async () => {
  const now = Math.floor(Date.now() / 1000);
  const box: { saved: ChatGptRecord | null } = { saved: null };
  const store = {
    hostId: () => "urn:uuid:11111111-1111-4111-8111-111111111111",
    load: () => box.saved,
    save(next: ChatGptRecord) {
      box.saved = next;
    },
  };
  const fetchImpl: AiFetch = async (input, init) => {
    const url = String(input);
    if (url.includes("openid-configuration")) {
      return new Response(
        JSON.stringify({
          issuer: SIWC.issuer,
          authorization_endpoint: SIWC.authorize,
          token_endpoint: SIWC.token,
          jwks_uri: SIWC.jwks,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/jwks")) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/oauth/token")) {
      const body = String(init?.body ?? "");
      assert.match(body, /grant_type=authorization_code/);
      assert.doesNotMatch(body, /client_secret/);
      const authorize = new URL("https://auth.openai.com/api/accounts/authorize?nonce=skip");
      void authorize;
      const nonce = new URL(lastAuthorize).searchParams.get("nonce") ?? "";
      const idToken = signJwt({
        iss: SIWC.issuer,
        aud: "oaiapp_test",
        sub: "user_1",
        email: "you@example.com",
        nonce,
        iat: now,
        exp: now + 3600,
      });
      return new Response(
        JSON.stringify({
          access_token: "access_test",
          refresh_token: "refresh_test",
          id_token: idToken,
          token_type: "Bearer",
          expires_in: 3600,
          scope: SIWC.scope,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(url);
  };
  let lastAuthorize = "";
  const record = await signInWithChatGpt({
    fetchImpl,
    store,
    openUrl: (url) => {
      lastAuthorize = url;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get("client_id"), SIWC.dynamicClient);
      const redirect = parsed.searchParams.get("redirect_uri") ?? "";
      void fetch(`${redirect}?code=abc&state=${parsed.searchParams.get("state")}&client_id=oaiapp_test`);
    },
  });
  assert.equal(record.clientId, "oaiapp_test");
  assert.equal(record.sharing, true);
  assert.equal(record.accessToken, "access_test");
  assert.equal(box.saved?.refreshToken, "refresh_test");
  assert.equal(JSON.stringify(record).includes("client_secret"), false);
});
