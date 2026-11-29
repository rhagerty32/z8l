import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { channelId, canJoin, JWT_ISSUER, TOKEN_TTL_SEC, TOPIC_PREFIX } from "./channel.ts";
import { pushEnv, registerEnv } from "./env.ts";
import { RelayError } from "./errors.ts";
import {
  createCertSource,
  GOOGLE_CERTS_URL,
  GOOGLE_TOKENINFO_URL,
  verifyGoogleUser,
  verifyPubsubPushToken,
} from "./google.ts";
import { signHs256, verifyHs256 } from "./jwt.ts";
import { handlePush } from "./push.ts";
import { handleRegister, type RegisterDeps } from "./register.ts";
import {
  AUDIENCE,
  CLIENT_ID,
  fakeFetch,
  json,
  makeKey,
  NOW_SEC,
  pubsubBody,
  pushClaims,
  SA_EMAIL,
  signRs256,
} from "./testKit.ts";

const HMAC = "hmac-secret-for-tests";
const JWT_SECRET = "jwt-secret-for-tests-0123456789abcdef";
const WATCH_TOPIC = "projects/z8l-prod/topics/z8l-gmail";
const SUPABASE_URL = "https://abc.supabase.co";
const SERVICE_KEY = "service-key-for-tests";

const googleKey = await makeKey("google-1");
const otherKey = await makeKey("google-1"); // same kid, different key material: a forgery
const rotatedKey = await makeKey("google-2");

function certsFor(...keys: typeof googleKey[]) {
  const f = fakeFetch({ [GOOGLE_CERTS_URL]: () => json({ keys: keys.map((key) => key.jwk) }) });
  return { source: createCertSource(f.fn, () => NOW_SEC * 1000), ...f };
}

async function rejects(promise: Promise<unknown>, status: number, message?: RegExp) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof RelayError, `expected RelayError, got ${String(error)}`);
    assert.equal(error.status, status);
    if (message) assert.match(error.message, message);
    return true;
  });
}

// ---------------------------------------------------------------- Pub/Sub OIDC verification

const pushOptions = { audience: AUDIENCE, serviceAccountEmail: SA_EMAIL, nowSec: NOW_SEC };

test("OIDC: a good token for our audience and service account passes", async () => {
  const token = await signRs256(googleKey, pushClaims());
  await verifyPubsubPushToken(`Bearer ${token}`, certsFor(googleKey).source, pushOptions);
});

test("OIDC: the accounts.google.com issuer form without https also passes", async () => {
  const token = await signRs256(googleKey, pushClaims({ iss: "accounts.google.com" }));
  await verifyPubsubPushToken(`Bearer ${token}`, certsFor(googleKey).source, pushOptions);
});

test("OIDC: an expired token is rejected, a token inside the 60 s skew is not", async () => {
  const certs = certsFor(googleKey).source;
  const expired = await signRs256(googleKey, pushClaims({ exp: NOW_SEC - 120 }));
  await rejects(verifyPubsubPushToken(`Bearer ${expired}`, certs, pushOptions), 401, /expired/);
  const justExpired = await signRs256(googleKey, pushClaims({ exp: NOW_SEC - 30 }));
  await verifyPubsubPushToken(`Bearer ${justExpired}`, certs, pushOptions);
});

test("OIDC: a bad signature is rejected (same kid, different key)", async () => {
  const forged = await signRs256(otherKey, pushClaims());
  await rejects(verifyPubsubPushToken(`Bearer ${forged}`, certsFor(googleKey).source, pushOptions), 401, /signature/);
});

test("OIDC: a tampered payload is rejected", async () => {
  const token = await signRs256(googleKey, pushClaims());
  const [h, , s] = token.split(".");
  const evil = btoa(JSON.stringify(pushClaims({ email: "attacker@evil.test" }))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  await rejects(verifyPubsubPushToken(`Bearer ${h}.${evil}.${s}`, certsFor(googleKey).source, pushOptions), 401, /signature/);
});

test("OIDC: wrong audience, wrong issuer, wrong service account, unverified email", async () => {
  const certs = certsFor(googleKey).source;
  const wrongAud = await signRs256(googleKey, pushClaims({ aud: "https://elsewhere.example/" }));
  await rejects(verifyPubsubPushToken(`Bearer ${wrongAud}`, certs, pushOptions), 401, /audience/);
  const wrongIss = await signRs256(googleKey, pushClaims({ iss: "https://evil.example" }));
  await rejects(verifyPubsubPushToken(`Bearer ${wrongIss}`, certs, pushOptions), 401, /issuer/);
  const wrongSa = await signRs256(googleKey, pushClaims({ email: "someone@z8l-prod.iam.gserviceaccount.com" }));
  await rejects(verifyPubsubPushToken(`Bearer ${wrongSa}`, certs, pushOptions), 403, /service account/);
  const unverified = await signRs256(googleKey, pushClaims({ email_verified: false }));
  await rejects(verifyPubsubPushToken(`Bearer ${unverified}`, certs, pushOptions), 403, /not verified/);
});

test("OIDC: alg none, HS256, missing or non-bearer headers are rejected", async () => {
  const certs = certsFor(googleKey).source;
  const none = `${btoa(JSON.stringify({ alg: "none", kid: "google-1" })).replace(/=+$/, "")}.${btoa(JSON.stringify(pushClaims())).replace(/=+$/, "")}.`;
  await rejects(verifyPubsubPushToken(`Bearer ${none}`, certs, pushOptions), 401);
  const hs = await signHs256(pushClaims(), "anything");
  await rejects(verifyPubsubPushToken(`Bearer ${hs}`, certs, pushOptions), 401, /algorithm/);
  await rejects(verifyPubsubPushToken(null, certs, pushOptions), 401, /bearer/);
  await rejects(verifyPubsubPushToken("Basic abc", certs, pushOptions), 401, /bearer/);
  await rejects(verifyPubsubPushToken("Bearer not.a.jwt", certs, pushOptions), 401);
});

test("OIDC: a rotated Google key is picked up with one refresh, an unknown key id is not trusted", async () => {
  const { source, calls } = certsFor(googleKey, rotatedKey);
  // The cache starts empty, so the first call fetches both keys.
  const token = await signRs256(rotatedKey, pushClaims());
  await verifyPubsubPushToken(`Bearer ${token}`, source, pushOptions);
  assert.equal(calls.length, 1);
  const stranger = await makeKey("not-a-google-key");
  const bad = await signRs256(stranger, pushClaims());
  await rejects(verifyPubsubPushToken(`Bearer ${bad}`, source, pushOptions), 401, /unknown signing key/);
  assert.ok(calls.length <= 2, "an unknown kid triggers at most one refetch, and a flood of them is rate limited");
});

test("OIDC: if Google's certs cannot be loaded and none are cached, the answer is 503, not a pass", async () => {
  const down = fakeFetch({ [GOOGLE_CERTS_URL]: () => new Response("no", { status: 500 }) });
  const source = createCertSource(down.fn, () => NOW_SEC * 1000);
  const token = await signRs256(googleKey, pushClaims());
  await rejects(verifyPubsubPushToken(`Bearer ${token}`, source, pushOptions), 503);
});

// ---------------------------------------------------------------- register auth

function registerDeps(over: Partial<RegisterDeps> & { tokeninfo?: (init?: RequestInit) => Response } = {}) {
  const f = fakeFetch({
    [GOOGLE_TOKENINFO_URL]: over.tokeninfo ?? (() => json({ aud: CLIENT_ID, azp: CLIENT_ID, email: "Ryan@Example.com", email_verified: "true", expires_in: "3000" })),
    [GOOGLE_CERTS_URL]: () => json({ keys: [googleKey.jwk] }),
  });
  const certs = createCertSource(f.fn, () => NOW_SEC * 1000);
  const deps: RegisterDeps = {
    verifyUser: (token) => verifyGoogleUser(token, { fetch: f.fn, certs }, { allowedClientIds: [CLIENT_ID], nowSec: NOW_SEC }),
    nowSec: () => NOW_SEC,
    config: { hmacSecret: HMAC, jwtSecret: JWT_SECRET, watchTopic: WATCH_TOPIC },
    ...over,
  };
  return { deps, ...f };
}

function registerRequest(token: string | null, method = "POST") {
  return new Request("https://abc.supabase.co/functions/v1/gmail-register", {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

test("register: a good access token gets a one-hour JWT scoped to the user's own opaque channel", async () => {
  const { deps, calls } = registerDeps();
  const response = await handleRegister(registerRequest("ya29.good-access-token"), deps);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = (await response.json()) as { channel: string; topic: string; jwt: string; expiresAt: number; watchTopic: string };
  assert.match(body.channel, /^[0-9a-f]{32}$/);
  assert.equal(body.topic, `${TOPIC_PREFIX}${body.channel}`);
  assert.equal(body.watchTopic, WATCH_TOPIC);
  assert.equal(body.expiresAt, NOW_SEC + TOKEN_TTL_SEC);
  assert.equal(body.channel, await channelId("ryan@example.com", HMAC), "email case does not matter");
  assert.ok(!JSON.stringify(body).includes("example.com"), "the email is not in the response");
  const claims = await verifyHs256(body.jwt, JWT_SECRET, NOW_SEC);
  assert.equal(claims.iss, JWT_ISSUER);
  assert.equal(claims.role, "authenticated");
  assert.equal(claims.chan, body.channel);
  assert.ok(!JSON.stringify(claims).includes("example.com"), "the email is not inside the JWT either");
  assert.equal(calls[0].url, GOOGLE_TOKENINFO_URL);
  assert.ok(!calls[0].url.includes("ya29"), "the access token goes in the POST body, not the URL");
});

test("register: a Google ID token for our client id also works, one for another app does not", async () => {
  const { deps } = registerDeps();
  const claims = { iss: "https://accounts.google.com", aud: CLIENT_ID, email: "ryan@example.com", email_verified: true, iat: NOW_SEC - 5, exp: NOW_SEC + 3000 };
  const good = await signRs256(googleKey, claims);
  assert.equal((await handleRegister(registerRequest(good), deps)).status, 200);
  const otherApp = await signRs256(googleKey, { ...claims, aud: "999-other.apps.googleusercontent.com" });
  assert.equal((await handleRegister(registerRequest(otherApp), deps)).status, 401);
  const expired = await signRs256(googleKey, { ...claims, exp: NOW_SEC - 500 });
  assert.equal((await handleRegister(registerRequest(expired), deps)).status, 401);
  const forged = await signRs256(otherKey, claims);
  assert.equal((await handleRegister(registerRequest(forged), deps)).status, 401);
});

test("register: no token, wrong method, Google rejection, other app's token, unverified email, expiry", async () => {
  assert.equal((await handleRegister(registerRequest(null), registerDeps().deps)).status, 401);
  assert.equal((await handleRegister(registerRequest("ya29.x", "GET"), registerDeps().deps)).status, 405);
  const rejected = registerDeps({ tokeninfo: () => json({ error: "invalid_token" }, 400) });
  assert.equal((await handleRegister(registerRequest("ya29.bad"), rejected.deps)).status, 401);
  const otherApp = registerDeps({ tokeninfo: () => json({ aud: "999-other.apps.googleusercontent.com", email: "a@b.c", email_verified: "true", expires_in: "100" }) });
  assert.equal((await handleRegister(registerRequest("ya29.other"), otherApp.deps)).status, 401);
  const mismatchedAzp = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, azp: "999-other", email: "a@b.c", email_verified: "true", expires_in: "100" }) });
  assert.equal((await handleRegister(registerRequest("ya29.azp"), mismatchedAzp.deps)).status, 401);
  const unverified = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, email: "a@b.c", email_verified: "false", expires_in: "100" }) });
  assert.equal((await handleRegister(registerRequest("ya29.u"), unverified.deps)).status, 401);
  const expired = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, email: "a@b.c", email_verified: "true", expires_in: "0" }) });
  assert.equal((await handleRegister(registerRequest("ya29.e"), expired.deps)).status, 401);
  const noEmail = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, expires_in: "100" }) });
  assert.equal((await handleRegister(registerRequest("ya29.n"), noEmail.deps)).status, 401);
});

test("register: Google being down is a 503, a missing secret is a 500 that leaks nothing", async () => {
  const down = registerDeps({ tokeninfo: () => new Response("oops", { status: 503 }) });
  assert.equal((await handleRegister(registerRequest("ya29.x"), down.deps)).status, 503);
  const unconfigured = registerDeps({ config: null });
  const response = await handleRegister(registerRequest("ya29.x"), unconfigured.deps);
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes(JWT_SECRET));
});

test("register: two accounts always get different channels and tokens that cannot join each other's", async () => {
  const a = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, email: "alice@example.com", email_verified: "true", expires_in: "100" }) });
  const b = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, email: "bob@example.com", email_verified: "true", expires_in: "100" }) });
  const ra = (await (await handleRegister(registerRequest("ya29.a"), a.deps)).json()) as { channel: string; topic: string; jwt: string };
  const rb = (await (await handleRegister(registerRequest("ya29.b"), b.deps)).json()) as { channel: string; topic: string; jwt: string };
  assert.notEqual(ra.channel, rb.channel);
  const ca = await verifyHs256(ra.jwt, JWT_SECRET, NOW_SEC);
  const cb = await verifyHs256(rb.jwt, JWT_SECRET, NOW_SEC);
  assert.equal(canJoin(ca, ra.topic), true);
  assert.equal(canJoin(cb, rb.topic), true);
  assert.equal(canJoin(ca, rb.topic), false, "alice cannot join bob's channel");
  assert.equal(canJoin(cb, ra.topic), false, "bob cannot join alice's channel");
  // Channel ids depend on the server secret, so knowing an address does not give the channel name.
  assert.notEqual(await channelId("alice@example.com", "another-secret"), ra.channel);
});

// ---------------------------------------------------------------- channel authorization

test("channel authorization: one topic, receive only, broadcast extension only", async () => {
  const chan = await channelId("ryan@example.com", HMAC);
  const claims = { iss: JWT_ISSUER, role: "authenticated", chan };
  const topic = `${TOPIC_PREFIX}${chan}`;
  assert.equal(canJoin(claims, topic), true);
  assert.equal(canJoin(claims, topic, "broadcast", "insert"), false, "clients can never broadcast");
  assert.equal(canJoin(claims, topic, "presence"), false);
  assert.equal(canJoin(claims, `${TOPIC_PREFIX}${"0".repeat(32)}`), false);
  assert.equal(canJoin(claims, `${topic}x`), false);
  assert.equal(canJoin(claims, chan), false, "missing prefix");
  assert.equal(canJoin({ ...claims, role: "anon" }, topic), false);
  assert.equal(canJoin({ ...claims, iss: "supabase" }, topic), false, "an ordinary Supabase Auth user has no chan claim and a different issuer");
  assert.equal(canJoin({ iss: JWT_ISSUER, role: "authenticated" }, topic), false);
  assert.equal(canJoin({ ...claims, chan: "*" }, `${TOPIC_PREFIX}*`), false);
  assert.equal(canJoin({ ...claims, chan: "A".repeat(32) }, `${TOPIC_PREFIX}${"A".repeat(32)}`), false, "only lowercase hex channel ids");
});

test("channel authorization: a token signed with the wrong secret or past expiry is useless", async () => {
  const claims = { iss: JWT_ISSUER, role: "authenticated", chan: "a".repeat(32), exp: NOW_SEC + 100 };
  const forged = await signHs256(claims, "not-the-secret");
  await rejects(verifyHs256(forged, JWT_SECRET, NOW_SEC), 401, /signature/);
  const old = await signHs256({ ...claims, exp: NOW_SEC - 1 }, JWT_SECRET);
  await rejects(verifyHs256(old, JWT_SECRET, NOW_SEC), 401, /expired/);
});

test("the SQL migration enforces the same rule canJoin() models", () => {
  const sql = readFileSync(new URL("../../migrations/20261128000000_gmail_push_channels.sql", import.meta.url), "utf8");
  const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  assert.match(code, /on realtime\.messages\s+for select\s+to authenticated/i, "receive-only, authenticated role only");
  assert.doesNotMatch(code, /for (insert|update|delete|all)/i, "no client write policy of any kind");
  assert.doesNotMatch(code, /alter table/i, "RLS is already on; ALTER TABLE would fail with must be owner");
  assert.match(code, /extension = 'broadcast'/);
  assert.match(code, /auth\.jwt\(\) ->> 'iss'\) = 'z8l-relay'/);
  assert.match(code, /realtime\.topic\(\)\) = 'gmail:' \|\| \(select auth\.jwt\(\) ->> 'chan'\)/);
  assert.equal(JWT_ISSUER, "z8l-relay");
  assert.equal(TOPIC_PREFIX, "gmail:");
  assert.match(code, /\^\[0-9a-f\]\{32\}\$/);
});

// ---------------------------------------------------------------- push endpoint

function pushRequest(body: string, token: string | null = "t") {
  return new Request("https://abc.supabase.co/functions/v1/gmail-push", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}`, "content-type": "application/json" } : { "content-type": "application/json" },
    body,
  });
}

async function pushDeps(opts: { broadcast?: () => Response; authError?: RelayError } = {}) {
  const f = fakeFetch({ [`${SUPABASE_URL}/realtime/v1/api/broadcast`]: opts.broadcast ?? (() => new Response(null, { status: 202 })) });
  return {
    ...f,
    deps: {
      authenticate: async () => {
        if (opts.authError) throw opts.authError;
      },
      fetch: f.fn,
      config: { hmacSecret: HMAC, supabaseUrl: SUPABASE_URL, serviceKey: SERVICE_KEY },
    },
  };
}

test("push: an authenticated notification becomes one private broadcast with only a ping and a historyId", async () => {
  const { deps, calls } = await pushDeps();
  const response = await handlePush(pushRequest(pubsubBody("Ryan@Example.com", "9876543210")), deps);
  assert.equal(response.status, 204);
  assert.equal(calls.length, 1);
  const sent = JSON.parse(String(calls[0].init?.body)) as { messages: Array<{ topic: string; event: string; payload: unknown; private: boolean }> };
  const chan = await channelId("ryan@example.com", HMAC);
  assert.deepEqual(sent.messages, [{ topic: `gmail:${chan}`, event: "changed", payload: { historyId: "9876543210" }, private: true }]);
  assert.ok(!String(calls[0].init?.body).includes("example.com"), "no address and no mail content in the broadcast");
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers.apikey, SERVICE_KEY);
  assert.equal(headers.authorization, `Bearer ${SERVICE_KEY}`);
});

test("push: a numeric historyId is accepted and normalised to a string", async () => {
  const { deps, calls } = await pushDeps();
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", 12345)), deps)).status, 204);
  assert.equal(JSON.parse(String(calls[0].init?.body)).messages[0].payload.historyId, "12345");
});

test("push: failed authentication broadcasts nothing", async () => {
  const { deps, calls } = await pushDeps({ authError: new RelayError(401, "bad token signature") });
  const response = await handlePush(pushRequest(pubsubBody("a@b.co", "1")), deps);
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await handlePush(new Request("https://x/", { method: "GET" }), deps)).status, 405);
});

test("push: end to end with the real OIDC check, good token broadcasts and a forged one does not", async () => {
  const certs = certsFor(googleKey).source;
  const { deps, calls } = await pushDeps();
  const real = {
    ...deps,
    authenticate: (authorization: string | null) => verifyPubsubPushToken(authorization, certs, pushOptions),
  };
  const good = await signRs256(googleKey, pushClaims());
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "7"), good), real)).status, 204);
  assert.equal(calls.length, 1);
  const forged = await signRs256(otherKey, pushClaims());
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "8"), forged), real)).status, 401);
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "9"), null), real)).status, 401);
  assert.equal(calls.length, 1, "nothing was broadcast for the rejected calls");
});

test("push: junk messages are acked and dropped, a Realtime failure is retried by Pub/Sub", async () => {
  const { deps, calls } = await pushDeps();
  for (const body of ["not json", "{}", JSON.stringify({ message: { data: "!!!" } }), pubsubBody("no-at-sign", "1"), pubsubBody("a@b.co", "abc")]) {
    assert.equal((await handlePush(pushRequest(body), deps)).status, 204, body);
  }
  assert.equal(calls.length, 0);
  const failing = await pushDeps({ broadcast: () => new Response("down", { status: 500 }) });
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "1")), failing.deps)).status, 502);
  const unconfigured = { ...(await pushDeps()).deps, config: null };
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "1")), unconfigured)).status, 500);
});

// ---------------------------------------------------------------- env

test("env: both functions refuse to run without their secrets, and read the right names", () => {
  const all: Record<string, string> = {
    PUBSUB_AUDIENCE: AUDIENCE,
    PUBSUB_SA_EMAIL: SA_EMAIL,
    RELAY_HMAC_SECRET: HMAC,
    RELAY_JWT_SECRET: JWT_SECRET,
    GOOGLE_OAUTH_CLIENT_IDS: `${CLIENT_ID}, other.apps.googleusercontent.com`,
    GMAIL_WATCH_TOPIC: WATCH_TOPIC,
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  };
  const read = (name: string) => all[name];
  assert.deepEqual(pushEnv(read).auth, { audience: AUDIENCE, serviceAccountEmail: SA_EMAIL });
  assert.equal(pushEnv(read).config?.serviceKey, SERVICE_KEY);
  assert.deepEqual(registerEnv(read).allowedClientIds, [CLIENT_ID, "other.apps.googleusercontent.com"]);
  assert.ok(registerEnv(read).config);
  assert.equal(pushEnv((name) => (name === "PUBSUB_SA_EMAIL" ? undefined : all[name])).auth, null);
  assert.equal(registerEnv((name) => (name === "RELAY_JWT_SECRET" ? undefined : all[name])).config, null);
  assert.equal(registerEnv((name) => (name === "GMAIL_WATCH_TOPIC" ? "not-a-topic" : all[name])).config, null);
  const viaSecretKeys = (name: string) => (name === "SUPABASE_SERVICE_ROLE_KEY" ? undefined : name === "SUPABASE_SECRET_KEYS" ? JSON.stringify({ default: "sb_secret_x" }) : all[name]);
  assert.equal(pushEnv(viaSecretKeys).config?.serviceKey, "sb_secret_x");
});
