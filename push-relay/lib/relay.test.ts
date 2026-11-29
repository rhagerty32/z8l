import assert from "node:assert/strict";
import test from "node:test";
import { channelFromListenToken, channelId, JWT_ISSUER, LISTEN_AUDIENCE, mintListenToken, pingKey, TOKEN_TTL_SEC } from "./channel.ts";
import { listenEnv, pollSeconds, pushEnv, redisEnv, registerEnv } from "./env.ts";
import { RelayError } from "./errors.ts";
import {
  createCertSource,
  GOOGLE_CERTS_URL,
  GOOGLE_TOKENINFO_URL,
  verifyGoogleUser,
  verifyPubsubPushToken,
} from "./google.ts";
import { signHs256, verifyHs256 } from "./jwt.ts";
import { handleListen, type ListenDeps } from "./listen.ts";
import { handlePush } from "./push.ts";
import { createRedis } from "./redis.ts";
import { handleRegister, type RegisterDeps } from "./register.ts";
import {
  AUDIENCE,
  CLIENT_ID,
  fakeFetch,
  fakeRedis,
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
    config: { hmacSecret: HMAC, jwtSecret: JWT_SECRET, watchTopic: WATCH_TOPIC, pollSec: 30 },
    ...over,
  };
  return { deps, ...f };
}

function registerRequest(token: string | null, method = "POST") {
  return new Request("https://z8l-push-relay.vercel.app/api/gmail-register", {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

type Registered = { channel: string; token: string; expiresAt: number; watchTopic: string; pollSec: number };

test("register: a good access token gets an opaque channel id, a one-hour signed token, the watch topic and the poll interval", async () => {
  const { deps, calls } = registerDeps();
  const response = await handleRegister(registerRequest("ya29.good-access-token"), deps);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = (await response.json()) as Registered;
  assert.match(body.channel, /^[0-9a-f]{32}$/);
  assert.equal(body.watchTopic, WATCH_TOPIC);
  assert.equal(body.pollSec, 30);
  assert.equal(body.expiresAt, NOW_SEC + TOKEN_TTL_SEC);
  assert.equal(body.channel, await channelId("ryan@example.com", HMAC), "email case does not matter");
  assert.ok(!JSON.stringify(body).includes("example.com"), "the email is not in the response");
  const claims = await verifyHs256(body.token, JWT_SECRET, NOW_SEC);
  assert.equal(claims.iss, JWT_ISSUER);
  assert.equal(claims.aud, LISTEN_AUDIENCE);
  assert.equal(claims.chan, body.channel);
  assert.equal(claims.exp, body.expiresAt);
  assert.ok(!JSON.stringify(claims).includes("example.com"), "the email is not inside the token either");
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

// ---------------------------------------------------------------- channel authorization (listen)

async function registerAs(email: string): Promise<Registered> {
  const r = registerDeps({ tokeninfo: () => json({ aud: CLIENT_ID, email, email_verified: "true", expires_in: "100" }) });
  return (await (await handleRegister(registerRequest("ya29.any"), r.deps)).json()) as Registered;
}

function listenRequest(token: string | null, method = "GET", extra = "") {
  return new Request(`https://z8l-push-relay.vercel.app/api/gmail-listen${extra}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function listenDeps(redis: ListenDeps["redis"], over: Partial<ListenDeps> = {}): ListenDeps {
  return { nowSec: () => NOW_SEC, redis, config: { jwtSecret: JWT_SECRET, pollSec: 30 }, disabled: false, ...over };
}

test("channel authorization: two accounts get different channels and each token reads only its own mailbox's ping", async () => {
  const alice = await registerAs("alice@example.com");
  const bob = await registerAs("bob@example.com");
  assert.notEqual(alice.channel, bob.channel);
  assert.notEqual(await channelId("alice@example.com", "another-secret"), alice.channel, "ids depend on the server secret");
  const { redis, store } = fakeRedis();
  store.set(pingKey(alice.channel), "111");
  store.set(pingKey(bob.channel), "222");
  const ask = async (token: string, extra = "") => (await (await handleListen(listenRequest(token, "GET", extra), listenDeps(redis))).json()) as { historyId: string | null };
  assert.equal((await ask(alice.token)).historyId, "111");
  assert.equal((await ask(bob.token)).historyId, "222");
  // Nothing in the request can redirect a token to another channel.
  assert.equal((await ask(alice.token, `?chan=${bob.channel}&channel=${bob.channel}`)).historyId, "111");
  assert.equal(await channelFromListenToken(alice.token, JWT_SECRET, NOW_SEC), alice.channel);
});

test("listen: a missing, forged, expired, wrong-audience or wrong-issuer token is rejected before Redis is touched", async () => {
  const { redis, commands } = fakeRedis();
  const deps = listenDeps(redis);
  const chan = "a".repeat(32);
  const good = await mintListenToken(chan, NOW_SEC, JWT_SECRET);
  assert.equal((await handleListen(listenRequest(good), deps)).status, 200);
  const before = commands.length;
  const claims = { iss: JWT_ISSUER, aud: LISTEN_AUDIENCE, chan, iat: NOW_SEC, exp: NOW_SEC + 100 };
  const rejected = [
    null,
    "junk",
    await signHs256(claims, "not-the-secret"),
    await signHs256({ ...claims, exp: NOW_SEC - 1 }, JWT_SECRET),
    await signHs256({ ...claims, aud: "somewhere-else" }, JWT_SECRET),
    await signHs256({ ...claims, iss: "someone-else" }, JWT_SECRET),
    await signHs256({ ...claims, chan: "*" }, JWT_SECRET),
    await signHs256({ ...claims, chan: "A".repeat(32) }, JWT_SECRET),
    await signHs256({ iss: JWT_ISSUER, aud: LISTEN_AUDIENCE, exp: NOW_SEC + 100 }, JWT_SECRET),
  ];
  for (const token of rejected) assert.equal((await handleListen(listenRequest(token), deps)).status, 401, String(token).slice(0, 20));
  assert.equal(commands.length, before, "Redis was never asked");
  assert.equal((await handleListen(listenRequest(good, "POST"), deps)).status, 405);
});

test("listen: no ping yet is null, the answer carries the poll interval, Redis trouble and the kill switch are 503", async () => {
  const { redis, store } = fakeRedis();
  const chan = "b".repeat(32);
  const token = await mintListenToken(chan, NOW_SEC, JWT_SECRET);
  const first = (await (await handleListen(listenRequest(token), listenDeps(redis))).json()) as { historyId: string | null; pollSec: number };
  assert.deepEqual(first, { historyId: null, pollSec: 30 });
  store.set(pingKey(chan), "18446744073709551615");
  const second = (await (await handleListen(listenRequest(token), listenDeps(redis))).json()) as { historyId: string };
  assert.equal(second.historyId, "18446744073709551615");
  store.set(pingKey(chan), "not-a-history-id");
  assert.equal(((await (await handleListen(listenRequest(token), listenDeps(redis))).json()) as { historyId: null }).historyId, null);
  const limited = fakeRedis({ fail: () => true });
  assert.equal((await handleListen(listenRequest(token), listenDeps(limited.redis))).status, 503);
  assert.equal((await handleListen(listenRequest(token), listenDeps(redis, { disabled: true }))).status, 503);
  assert.equal((await handleListen(listenRequest(token), listenDeps(null))).status, 500);
  assert.equal((await handleListen(listenRequest(token), listenDeps(redis, { config: null }))).status, 500);
});

test("listen costs exactly one Redis command, and register costs none", async () => {
  const { redis, commands } = fakeRedis();
  const registered = await registerAs("carol@example.com");
  assert.equal(commands.length, 0);
  await handleListen(listenRequest(registered.token), listenDeps(redis));
  assert.deepEqual(commands, [["GET", pingKey(registered.channel)]]);
});

// ---------------------------------------------------------------- push endpoint

function pushRequest(body: string, token: string | null = "t") {
  return new Request("https://z8l-push-relay.vercel.app/api/gmail-push", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}`, "content-type": "application/json" } : { "content-type": "application/json" },
    body,
  });
}

function pushDeps(opts: { authError?: RelayError; fail?: () => boolean } = {}) {
  const fake = fakeRedis({ fail: opts.fail });
  return {
    ...fake,
    deps: {
      authenticate: async () => {
        if (opts.authError) throw opts.authError;
      },
      redis: fake.redis,
      config: { hmacSecret: HMAC },
    },
  };
}

test("push: an authenticated notification becomes one Redis SET holding only the historyId, under an opaque key", async () => {
  const { deps, commands, store } = pushDeps();
  const response = await handlePush(pushRequest(pubsubBody("Ryan@Example.com", "9876543210")), deps);
  assert.equal(response.status, 204);
  const chan = await channelId("ryan@example.com", HMAC);
  assert.deepEqual(commands, [["SET", pingKey(chan), "9876543210", "EX", 7 * 24 * 3600]]);
  assert.equal(store.get(pingKey(chan)), "9876543210");
  assert.ok(![...store.keys(), ...store.values()].some((v) => v.includes("example.com")), "no address and no mail content stored");
});

test("push: a numeric historyId is accepted and normalised to a string", async () => {
  const { deps, store } = pushDeps();
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", 12345)), deps)).status, 204);
  assert.deepEqual([...store.values()], ["12345"]);
});

test("push: failed authentication stores nothing", async () => {
  const { deps, commands } = pushDeps({ authError: new RelayError(401, "bad token signature") });
  const response = await handlePush(pushRequest(pubsubBody("a@b.co", "1")), deps);
  assert.equal(response.status, 401);
  assert.equal(commands.length, 0);
  assert.equal((await handlePush(new Request("https://x/", { method: "GET" }), deps)).status, 405);
});

test("push: end to end with the real OIDC check, a good token is stored and a forged or missing one is not", async () => {
  const certs = certsFor(googleKey).source;
  const { deps, commands } = pushDeps();
  const real = { ...deps, authenticate: (authorization: string | null) => verifyPubsubPushToken(authorization, certs, pushOptions) };
  const good = await signRs256(googleKey, pushClaims());
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "7"), good), real)).status, 204);
  assert.equal(commands.length, 1);
  const forged = await signRs256(otherKey, pushClaims());
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "8"), forged), real)).status, 401);
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "9"), null), real)).status, 401);
  const wrongAud = await signRs256(googleKey, pushClaims({ aud: "https://elsewhere.example/" }));
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "9"), wrongAud), real)).status, 401);
  assert.equal(commands.length, 1, "nothing was stored for the rejected calls");
});

test("push: junk messages are acked and dropped, a Redis failure or limit is a 503 so Pub/Sub retries", async () => {
  const { deps, commands } = pushDeps();
  for (const body of ["not json", "{}", JSON.stringify({ message: { data: "!!!" } }), pubsubBody("no-at-sign", "1"), pubsubBody("a@b.co", "abc")]) {
    assert.equal((await handlePush(pushRequest(body), deps)).status, 204, body);
  }
  assert.equal(commands.length, 0);
  const failing = pushDeps({ fail: () => true });
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "1")), failing.deps)).status, 503);
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "1")), { ...deps, config: null })).status, 500);
  assert.equal((await handlePush(pushRequest(pubsubBody("a@b.co", "1")), { ...deps, redis: null })).status, 500);
});

// ---------------------------------------------------------------- Redis client

test("redis: sends one authenticated POST per command and maps a refused or failing Redis to 503", async () => {
  const ok = fakeFetch({ "https://redis.example": () => json({ result: "OK" }) });
  const redis = createRedis(ok.fn, { url: "https://redis.example", token: "tok" });
  assert.equal(await redis.command(["SET", "k", "v"]), "OK");
  assert.equal(ok.calls.length, 1);
  assert.equal((ok.calls[0].init?.headers as Record<string, string>).authorization, "Bearer tok");
  assert.equal(ok.calls[0].init?.body, JSON.stringify(["SET", "k", "v"]));
  const limited = createRedis(fakeFetch({ "https://redis.example": () => json({ error: "max requests limit exceeded" }, 429) }).fn, { url: "https://redis.example", token: "t" });
  await rejects(limited.command(["GET", "k"]), 503);
  const errored = createRedis(fakeFetch({ "https://redis.example": () => json({ error: "ERR" }) }).fn, { url: "https://redis.example", token: "t" });
  await rejects(errored.command(["GET", "k"]), 503);
  const down = createRedis(async () => { throw new Error("offline"); }, { url: "https://redis.example", token: "t" });
  await rejects(down.command(["GET", "k"]), 503);
});

// ---------------------------------------------------------------- env

test("env: each function refuses to run without its settings, and reads the right names", () => {
  const all: Record<string, string> = {
    PUBSUB_AUDIENCE: AUDIENCE,
    PUBSUB_SA_EMAIL: SA_EMAIL,
    RELAY_HMAC_SECRET: HMAC,
    RELAY_JWT_SECRET: JWT_SECRET,
    GOOGLE_OAUTH_CLIENT_IDS: `${CLIENT_ID}, other.apps.googleusercontent.com`,
    GMAIL_WATCH_TOPIC: WATCH_TOPIC,
    KV_REST_API_URL: "https://redis.example",
    KV_REST_API_TOKEN: "tok",
  };
  const read = (name: string) => all[name];
  assert.deepEqual(pushEnv(read).auth, { audience: AUDIENCE, serviceAccountEmail: SA_EMAIL });
  assert.ok(pushEnv(read).config && pushEnv(read).redis);
  assert.deepEqual(registerEnv(read).allowedClientIds, [CLIENT_ID, "other.apps.googleusercontent.com"]);
  assert.ok(registerEnv(read).config);
  assert.ok(listenEnv(read).config);
  assert.equal(pushEnv((name) => (name === "PUBSUB_SA_EMAIL" ? undefined : all[name])).auth, null);
  assert.equal(registerEnv((name) => (name === "RELAY_JWT_SECRET" ? undefined : all[name])).config, null);
  assert.equal(registerEnv((name) => (name === "GMAIL_WATCH_TOPIC" ? "not-a-topic" : all[name])).config, null);
  assert.equal(listenEnv((name) => (name === "RELAY_JWT_SECRET" ? undefined : all[name])).config, null);
});

test("env: Upstash's own variable names win over the Marketplace ones, insecure URLs are refused, the kill switch and poll interval parse", () => {
  assert.deepEqual(redisEnv((n) => ({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t1", KV_REST_API_URL: "https://b", KV_REST_API_TOKEN: "t2" })[n]), { url: "https://a.upstash.io", token: "t1" });
  assert.deepEqual(redisEnv((n) => ({ KV_REST_API_URL: "https://b.upstash.io", KV_REST_API_TOKEN: "t2" })[n]), { url: "https://b.upstash.io", token: "t2" });
  assert.equal(redisEnv((n) => ({ KV_REST_API_URL: "http://insecure", KV_REST_API_TOKEN: "t" })[n]), null);
  assert.equal(redisEnv(() => undefined), null);
  assert.equal(listenEnv((n) => ({ RELAY_JWT_SECRET: "s", RELAY_DISABLED: "1" })[n]).disabled, true);
  assert.equal(listenEnv((n) => ({ RELAY_JWT_SECRET: "s" })[n]).disabled, false);
  assert.equal(pollSeconds(() => undefined), 30);
  assert.equal(pollSeconds((n) => ({ RELAY_POLL_SECONDS: "45" })[n]), 45);
  assert.equal(pollSeconds((n) => ({ RELAY_POLL_SECONDS: "1" })[n]), 10, "floor of 10 s");
  assert.equal(pollSeconds((n) => ({ RELAY_POLL_SECONDS: "99999" })[n]), 300, "ceiling of 300 s");
  assert.equal(pollSeconds((n) => ({ RELAY_POLL_SECONDS: "soon" })[n]), 30);
});
