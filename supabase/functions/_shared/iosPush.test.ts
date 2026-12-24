import assert from "node:assert/strict";
import test from "node:test";
import { b64urlDecode, fromUtf8 } from "./b64.ts";
import { handleApnsRegister } from "./apnsRegister.ts";
import { handleNotificationDismiss } from "./notificationDismiss.ts";
import { handlePush } from "./push.ts";
import { pubsubBody } from "./testKit.ts";
import {
  decodeApnsPrivateKey,
  dismissApnsPayload,
  dismissBroadcastPayload,
  gmailSyncApnsPayload,
  sendBackgroundApns,
  staleApnsToken,
  wakeIosForGmail,
  type IosApnsCredentials,
} from "./iosPush.ts";
import { signApnsJwt } from "./apns.ts";

const TOKEN = "cd".repeat(32);
const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const STORE = { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" };

function pemFrom(pkcs8: ArrayBuffer): string {
  const bytes = new Uint8Array(pkcs8);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const body = btoa(binary).replace(/.{64}/g, "$&\n");
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
}

async function credentials(): Promise<IosApnsCredentials & { publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return {
    keyId: "KEYID12345",
    teamId: "Y334ZZ5CZ4",
    privateKey: pemFrom(pkcs8),
    bundleId: "email.z8l",
    useSandbox: false,
    publicKey: pair.publicKey,
  };
}

test("APNs key material accepts PEM, escaped PEM, and base64 PEM", async () => {
  const creds = await credentials();
  const pem = creds.privateKey;
  assert.equal(decodeApnsPrivateKey(pem).includes("BEGIN PRIVATE KEY"), true);
  assert.equal(decodeApnsPrivateKey(pem.replaceAll("\n", "\\n")).includes("\n"), true);
  const encoded = btoa(pem);
  assert.equal(decodeApnsPrivateKey(encoded).includes("BEGIN PRIVATE KEY"), true);
  const jwt = await signApnsJwt({ ...creds, privateKey: decodeApnsPrivateKey(encoded) }, 1_700_000_000);
  const [header, payload, signature] = jwt.split(".");
  assert.equal(JSON.parse(fromUtf8(b64urlDecode(header))).alg, "ES256");
  assert.equal(JSON.parse(fromUtf8(b64urlDecode(payload))).iss, creds.teamId);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    creds.publicKey,
    b64urlDecode(signature),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  assert.equal(ok, true);
});

test("dismiss and gmail-sync payloads stay silent background pushes", () => {
  assert.deepEqual(dismissApnsPayload("18f123abc", 4), {
    aps: { "content-available": 1, badge: 4 },
    type: "notification-dismiss",
    threadId: "18f123abc",
  });
  assert.deepEqual(dismissApnsPayload("18f123abc"), {
    aps: { "content-available": 1 },
    type: "notification-dismiss",
    threadId: "18f123abc",
  });
  assert.deepEqual(gmailSyncApnsPayload(), { aps: { "content-available": 1 }, type: "gmail-sync" });
  assert.deepEqual(dismissBroadcastPayload("18f123abc", 2), {
    type: "notification-dismiss",
    threadId: "18f123abc",
    unreadCount: 2,
  });
  assert.equal(staleApnsToken(410, ""), true);
  assert.equal(staleApnsToken(400, "BadDeviceToken"), true);
  assert.equal(staleApnsToken(400, "Unregistered"), true);
  assert.equal(staleApnsToken(200, ""), false);
});

test("iOS register upserts push_devices and unregister deletes the token", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const deps = {
    verifyUser: async () => ({ email: "Ryan@Example.com" }),
    nowMs: () => NOW,
    fetch: async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 201 });
    },
    store: STORE,
    config: { hmacSecret: "hmac-secret-for-tests", store: STORE },
  };
  const registered = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({
        email: "ryan@example.com",
        deviceToken: TOKEN,
        platform: "ios",
        bundleId: "email.z8l",
        sandbox: true,
      }),
    }),
    deps,
  );
  assert.equal(registered.status, 200);
  assert.equal(calls.length, 2);
  assert.match(calls[0]!.url, /\/rest\/v1\/push_devices\?email=eq\./);
  assert.match(calls[1]!.url, /\/rest\/v1\/push_devices\?on_conflict=email,device_token/);
  const stored = JSON.parse(String(calls[1]!.init?.body)) as {
    email: string;
    device_token: string;
    platform: string;
    bundle_id: string;
    sandbox: boolean;
  };
  assert.equal(stored.email, "ryan@example.com");
  assert.equal(stored.device_token, TOKEN);
  assert.equal(stored.platform, "ios");
  assert.equal(stored.bundle_id, "email.z8l");
  assert.equal(stored.sandbox, true);

  const removed = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ email: "ryan@example.com", deviceToken: TOKEN, unregister: true }),
    }),
    deps,
  );
  assert.equal(removed.status, 200);
  assert.equal(calls.at(-1)?.init?.method, "DELETE");

  const deleted = await handleApnsRegister(
    new Request("https://x/", {
      method: "DELETE",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ email: "ryan@example.com", deviceToken: TOKEN }),
    }),
    deps,
  );
  assert.equal(deleted.status, 200);

  const mismatch = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ email: "other@example.com", deviceToken: TOKEN }),
    }),
    deps,
  );
  assert.equal(mismatch.status, 403);
});

test("notification-dismiss broadcasts, skips APNs when secrets are unset, and drops a 410 token", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; headers: Headers; body: string }> = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, headers: new Headers(init?.headers), body });
    if (url.includes("/realtime/v1/api/broadcast")) return new Response(null, { status: 202 });
    if (url.includes("/rest/v1/push_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ email: "a@b.co", device_token: TOKEN, platform: "ios", bundle_id: "email.z8l", sandbox: false }]), {
          status: 200,
        });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("api.push.apple.com")) {
      return new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 });
    }
    return new Response(null, { status: 500 });
  };

  const skipped = await handleNotificationDismiss(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ email: "a@b.co", threadId: "18f123abc", unreadCount: 3 }),
    }),
    {
      verifyUser: async () => ({ email: "a@b.co" }),
      nowMs: () => NOW,
      fetch,
      config: { hmacSecret: "hmac-secret-for-tests", store: STORE },
      apns: null,
    },
  );
  assert.equal(skipped.status, 200);
  assert.deepEqual(await skipped.json(), { ok: true, apnsSkipped: true });
  const broadcast = calls.find((call) => call.url.includes("/realtime/v1/api/broadcast"));
  assert.ok(broadcast);
  const message = JSON.parse(broadcast.body) as {
    messages: Array<{ topic: string; event: string; payload: { type: string; threadId: string; unreadCount: number }; private: boolean }>;
  };
  assert.equal(message.messages[0]?.event, "notification-dismiss");
  assert.equal(message.messages[0]?.payload.type, "notification-dismiss");
  assert.equal(message.messages[0]?.payload.threadId, "18f123abc");
  assert.equal(message.messages[0]?.payload.unreadCount, 3);
  assert.equal(message.messages[0]?.topic.startsWith("gmail:"), true);
  assert.equal(message.messages[0]?.private, true);

  calls.length = 0;
  const pushed = await handleNotificationDismiss(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ email: "a@b.co", threadId: "thread:18f123abc", unreadCount: 1 }),
    }),
    {
      verifyUser: async () => ({ email: "A@B.co" }),
      nowMs: () => NOW,
      fetch,
      config: { hmacSecret: "hmac-secret-for-tests", store: STORE },
      apns: creds,
    },
  );
  assert.equal(pushed.status, 200);
  const apple = calls.find((call) => call.url.startsWith("https://api.push.apple.com/3/device/"));
  assert.ok(apple);
  assert.equal(apple.headers.get("apns-push-type"), "background");
  assert.equal(apple.headers.get("apns-priority"), "5");
  assert.equal(apple.headers.get("apns-topic"), "email.z8l");
  const payload = JSON.parse(apple.body) as { aps: { "content-available": number; badge: number }; type: string; threadId: string };
  assert.equal(payload.aps["content-available"], 1);
  assert.equal(payload.aps.badge, 1);
  assert.equal(payload.type, "notification-dismiss");
  assert.equal(payload.threadId, "18f123abc");
  assert.equal(calls.some((call) => call.method === "DELETE" && call.url.includes("/rest/v1/push_devices?")), true);
});

test("gmail-push still acks when the iOS wake is skipped, and a configured wake is silent", async () => {
  const creds = await credentials();
  let woke = false;
  const acked = await handlePush(new Request("https://x/", { method: "POST", body: pubsubBody("a@b.co", "5") }), {
    authenticate: async () => {},
    fetch: async () => new Response(null, { status: 202 }),
    config: { hmacSecret: "h", supabaseUrl: "https://abc.supabase.co", serviceKey: "k" },
    afterBroadcast: async () => {
      woke = true;
      await wakeIosForGmail({
        fetch: async () => new Response(null, { status: 500 }),
        store: STORE,
        email: "a@b.co",
        credentials: null,
        nowMs: NOW,
      });
    },
  });
  assert.equal(acked.status, 204);
  assert.equal(woke, true);

  const calls: Array<{ url: string; headers: Headers; body: string }> = [];
  await wakeIosForGmail({
    fetch: async (url, init) => {
      calls.push({ url, headers: new Headers(init?.headers), body: String(init?.body ?? "") });
      if (url.includes("/rest/v1/push_devices?")) {
        return new Response(JSON.stringify([{ email: "a@b.co", device_token: TOKEN, platform: "ios", bundle_id: "", sandbox: true }]), {
          status: 200,
        });
      }
      return new Response(null, { status: 200 });
    },
    store: STORE,
    email: "a@b.co",
    credentials: creds,
    nowMs: NOW,
  });
  const apple = calls.find((call) => call.url.includes("api.sandbox.push.apple.com"));
  assert.ok(apple);
  assert.equal(apple.headers.get("apns-push-type"), "background");
  assert.deepEqual(JSON.parse(apple.body), { aps: { "content-available": 1 }, type: "gmail-sync" });
});

test("background APNs posts to the sandbox host when asked", async () => {
  const creds = await credentials();
  const jwt = await signApnsJwt(creds, 1_700_000_000);
  let seen = "";
  const result = await sendBackgroundApns(
    async (url) => {
      seen = url;
      return new Response(null, { status: 200 });
    },
    { token: TOKEN, jwt, bundleId: "email.z8l", sandbox: true, payload: gmailSyncApnsPayload() },
  );
  assert.equal(result.status, 200);
  assert.equal(seen, `https://api.sandbox.push.apple.com/3/device/${TOKEN}`);
});
