import assert from "node:assert/strict";
import test from "node:test";
import {
  deleteDevice,
  deviceIsQuiet,
  deviceRegisterUnchanged,
  isDeviceToken,
  notifyInboxChange,
  signApnsJwt,
  STALE_AFTER_MS,
  upsertDevice,
  type ApnsCredentials,
} from "./apns.ts";
import { mailAlert, newestMailNotice, senderName } from "./gmailNotice.ts";
import { handleApnsRegister } from "./apnsRegister.ts";
import { b64urlDecode, fromUtf8 } from "./b64.ts";
import { handlePush } from "./push.ts";
import { pubsubBody } from "./testKit.ts";

const TOKEN = "ab".repeat(32);
const NOW = Date.parse("2026-12-07T00:00:00.000Z");

function pemFrom(pkcs8: ArrayBuffer): string {
  const bytes = new Uint8Array(pkcs8);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const body = btoa(binary).replace(/.{64}/g, "$&\n");
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
}

async function credentials(): Promise<ApnsCredentials & { publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return {
    keyId: "KEYID12345",
    teamId: "Y334ZZ5CZ4",
    privateKey: pemFrom(pkcs8),
    bundleId: "app.z8l.desktop",
    publicKey: pair.publicKey,
  };
}

test("a device token is hex, and a recent check-in is not quiet", () => {
  assert.equal(isDeviceToken(TOKEN), true);
  assert.equal(isDeviceToken("xyz"), false);
  assert.equal(STALE_AFTER_MS, 30 * 60 * 1000);
  assert.equal(deviceIsQuiet(new Date(NOW - STALE_AFTER_MS).toISOString(), NOW), true);
  assert.equal(deviceIsQuiet(new Date(NOW - 1000).toISOString(), NOW), false);
  assert.equal(deviceIsQuiet(new Date(0).toISOString(), NOW), true);
  assert.equal(senderName('"Ada Lovelace" <ada@example.com>'), "Ada Lovelace");
  const alert = mailAlert("Ada Lovelace", "Notes from the lab", "t-thread") as {
    aps: { alert: { title: string; body: string } };
    threadId: string;
  };
  assert.equal(alert.aps.alert.title, "Ada Lovelace");
  assert.equal(alert.aps.alert.body, "Notes from the lab");
  assert.equal(alert.threadId, "t-thread");
  const otpAlert = mailAlert("Ada", "Sign in", "t", "Your verification code is 482913") as {
    aps: { alert: { body: string } };
    otp: string;
  };
  assert.equal(otpAlert.aps.alert.body, "482913 has been copied!");
  assert.equal(otpAlert.otp, "482913");
});

test("the APNs JWT is ES256 and names the team and key", async () => {
  const creds = await credentials();
  const jwt = await signApnsJwt(creds, 1_700_000_000);
  const [header, payload, signature] = jwt.split(".");
  assert.equal(JSON.parse(fromUtf8(b64urlDecode(header))).kid, creds.keyId);
  assert.equal(JSON.parse(fromUtf8(b64urlDecode(payload))).iss, creds.teamId);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    creds.publicKey,
    b64urlDecode(signature),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  assert.equal(ok, true);
  const escaped = await signApnsJwt({ ...creds, privateKey: creds.privateKey.replaceAll("\n", "\\n") }, 1_700_000_000);
  assert.equal(escaped.split(".").length, 3);
});

test("register stores the token on the mailbox channel and rejects junk", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const response = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ token: TOKEN }),
    }),
    {
      verifyUser: async () => ({ email: "Ryan@Example.com" }),
      nowMs: () => NOW,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(null, { status: 201 });
      },
      config: { hmacSecret: "hmac-secret-for-tests", store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" } },
    },
  );
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(String(calls[0].init?.method ?? "GET"), "GET");
  const stored = JSON.parse(String(calls[1].init?.body)) as { token: string; channel: string };
  assert.equal(stored.token, TOKEN);
  assert.equal(stored.channel.includes("@"), false);
  const quietCalls: Array<{ url: string; init?: RequestInit }> = [];
  const quiet = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ token: TOKEN, quiet: true }),
    }),
    {
      verifyUser: async () => ({ email: "a@b.co" }),
      nowMs: () => NOW,
      fetch: async (url, init) => {
        quietCalls.push({ url, init });
        return new Response(null, { status: 201 });
      },
      config: { hmacSecret: "hmac-secret-for-tests", store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" } },
    },
  );
  assert.equal(quiet.status, 200);
  const quietBody = JSON.parse(String(quietCalls[1].init?.body)) as { last_seen_at: string };
  assert.equal(quietBody.last_seen_at, new Date(0).toISOString());
  assert.equal(String(calls[1].init?.body).includes("example.com"), false);
  const missing = await handleApnsRegister(
    new Request("https://x/", { method: "POST", headers: { authorization: "Bearer google-token" }, body: "{}" }),
    {
      verifyUser: async () => ({ email: "a@b.co" }),
      nowMs: () => NOW,
      fetch: async () => new Response(null, { status: 201 }),
      config: { hmacSecret: "hmac-secret-for-tests", store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" } },
    },
  );
  assert.equal(missing.status, 400);
});

test("register writes skip labels in the same upsert and skips a fresh unchanged row", async () => {
  const writes: Array<{ method: string; body: string }> = [];
  const first = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ token: TOKEN, skipLabels: ["CATEGORY_UPDATES"] }),
    }),
    {
      verifyUser: async () => ({ email: "a@b.co" }),
      nowMs: () => NOW,
      fetch: async (url, init) => {
        const method = String(init?.method ?? "GET");
        writes.push({ method, body: String(init?.body ?? "") });
        if (method === "GET") return new Response("[]", { status: 200 });
        return new Response(null, { status: 201 });
      },
      config: { hmacSecret: "hmac-secret-for-tests", store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" } },
    },
  );
  assert.equal(first.status, 200);
  assert.equal(writes.filter((call) => call.method === "PATCH").length, 0);
  const posted = writes.find((call) => call.method === "POST");
  assert.ok(posted);
  assert.equal(JSON.parse(posted.body).skip_labels, "CATEGORY_UPDATES");

  const { channelId } = await import("./channel.ts");
  const channel = await channelId("a@b.co", "hmac-secret-for-tests");
  const skipped: string[] = [];
  const again = await handleApnsRegister(
    new Request("https://x/", {
      method: "POST",
      headers: { authorization: "Bearer google-token" },
      body: JSON.stringify({ token: TOKEN, skipLabels: ["CATEGORY_UPDATES"] }),
    }),
    {
      verifyUser: async () => ({ email: "a@b.co" }),
      nowMs: () => NOW + 60_000,
      fetch: async (url, init) => {
        const method = String(init?.method ?? "GET");
        skipped.push(method);
        if (method === "GET") {
          return new Response(
            JSON.stringify([
              {
                token: TOKEN,
                channel,
                last_seen_at: new Date(NOW).toISOString(),
                refresh_token: "",
                history_id: "",
                skip_labels: "CATEGORY_UPDATES",
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(null, { status: 201 });
      },
      config: { hmacSecret: "hmac-secret-for-tests", store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" } },
    },
  );
  assert.equal(again.status, 200);
  assert.deepEqual(skipped, ["GET"]);
  assert.equal(
    deviceRegisterUnchanged(
      {
        token: TOKEN,
        channel,
        lastSeenAt: new Date(NOW).toISOString(),
        refreshToken: "",
        historyId: "",
        skipLabels: ["CATEGORY_UPDATES"],
      },
      { channel, seenAt: new Date(NOW + 60_000).toISOString(), skipLabels: ["CATEGORY_UPDATES"] },
      NOW + 60_000,
    ),
    true,
  );
});

test("a quiet Mac is told the sender and subject, and a dead token is removed", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; body: string }> = [];
  const fetch: (url: string, init?: RequestInit) => Promise<Response> = async (url, init) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, body });
    if (url.includes("/rest/v1/apns_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ token: TOKEN, refresh_token: "refresh", history_id: "10" }]), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "access" }), { status: 200 });
    if (url.includes("/history?")) {
      return new Response(JSON.stringify({ history: [{ messagesAdded: [{ message: { id: "m1", labelIds: ["INBOX"] } }] }] }), { status: 200 });
    }
    if (url.includes("/messages/m1")) {
      return new Response(JSON.stringify({
        threadId: "t-thread",
        labelIds: ["INBOX"],
        payload: { headers: [{ name: "From", value: "Ada Lovelace <ada@example.com>" }, { name: "Subject", value: "Notes from the lab" }] },
      }), { status: 200 });
    }
    if (url.includes("api.push.apple.com")) return new Response(null, { status: 410 });
    return new Response(null, { status: 500 });
  };
  await notifyInboxChange({
    fetch,
    email: "a@b.co",
    historyId: "99",
    nowMs: NOW,
    hmacSecret: "hmac-secret-for-tests",
    store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" },
    apns: creds,
    google: { clientId: "client", clientSecret: "secret" },
  });
  const pushed = calls.find((call) => call.url.startsWith("https://api.push.apple.com/3/device/"));
  assert.ok(pushed);
  const alert = JSON.parse(pushed.body) as { aps: { alert: { title: string; body: string } }; threadId: string };
  assert.equal(alert.aps.alert.title, "Ada Lovelace");
  assert.equal(alert.aps.alert.body, "Notes from the lab");
  assert.equal(alert.threadId, "t-thread");
  assert.equal("otp" in alert, false);
  assert.ok(calls.some((call) => call.method === "DELETE"));
  assert.equal(calls.some((call) => call.url.includes("a@b.co") || call.body.includes("a@b.co")), false);
  const notice = await newestMailNotice(fetch, "access", "10");
  assert.deepEqual(notice, { sender: "Ada Lovelace", subject: "Notes from the lab", threadId: "t-thread", snippet: "" });

  let extra = false;
  const acked = await handlePush(
    new Request("https://x/", { method: "POST", body: pubsubBody("a@b.co", "5") }),
    {
      authenticate: async () => {},
      fetch: async () => new Response(null, { status: 202 }),
      config: { hmacSecret: "h", supabaseUrl: "https://abc.supabase.co", serviceKey: "k" },
      afterBroadcast: async () => {
        extra = true;
        throw new Error("apple down");
      },
    },
  );
  assert.equal(acked.status, 204);
  assert.equal(extra, true);
  await upsertDevice(fetch, { supabaseUrl: "https://abc.supabase.co", serviceKey: "s" }, { token: TOKEN, channel: "abc", seenAt: new Date(NOW).toISOString() });
  await deleteDevice(fetch, { supabaseUrl: "https://abc.supabase.co", serviceKey: "s" }, TOKEN);
});

function historyPatches(calls: Array<{ method: string; url: string; body: string }>): string[] {
  return calls
    .filter((call) => call.method === "PATCH" && call.url.includes("/rest/v1/apns_devices?") && call.body.includes("history_id"))
    .map((call) => call.body);
}

test("history 404 does not advance the device cursor when inbox catch-up cannot confirm", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; body: string }> = [];
  const fetch: (url: string, init?: RequestInit) => Promise<Response> = async (url, init) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, body });
    if (url.includes("/rest/v1/apns_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ token: TOKEN, refresh_token: "refresh", history_id: "10" }]), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "access" }), { status: 200 });
    if (url.includes("/history?")) return new Response(null, { status: 404 });
    if (url.includes("/messages?")) return new Response(null, { status: 500 });
    return new Response(null, { status: 500 });
  };
  await notifyInboxChange({
    fetch,
    email: "a@b.co",
    historyId: "99",
    nowMs: NOW,
    hmacSecret: "hmac-secret-for-tests",
    store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" },
    apns: creds,
    google: { clientId: "client", clientSecret: "secret" },
  });
  assert.deepEqual(historyPatches(calls), [], "a 404 gap must leave the old history cursor");
  assert.equal(calls.some((call) => call.url.startsWith("https://api.push.apple.com/3/device/")), false);
});

test("history 404 catch-up banners the newest inbox message then advances the cursor", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; body: string }> = [];
  const fetch: (url: string, init?: RequestInit) => Promise<Response> = async (url, init) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, body });
    if (url.includes("/rest/v1/apns_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ token: TOKEN, refresh_token: "refresh", history_id: "10" }]), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "access" }), { status: 200 });
    if (url.includes("/history?")) return new Response(null, { status: 404 });
    if (url.includes("/messages?") && url.includes("labelIds=INBOX")) {
      return new Response(JSON.stringify({ messages: [{ id: "m-new", threadId: "t-new" }] }), { status: 200 });
    }
    if (url.includes("/messages/m-new")) {
      return new Response(JSON.stringify({
        threadId: "t-new",
        labelIds: ["INBOX", "UNREAD"],
        snippet: "See you at noon",
        payload: { headers: [{ name: "From", value: "Ada Lovelace <ada@example.com>" }, { name: "Subject", value: "Lunch" }] },
      }), { status: 200 });
    }
    if (url.includes("api.push.apple.com")) return new Response(null, { status: 200 });
    return new Response(null, { status: 500 });
  };
  await notifyInboxChange({
    fetch,
    email: "a@b.co",
    historyId: "99",
    nowMs: NOW,
    hmacSecret: "hmac-secret-for-tests",
    store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" },
    apns: creds,
    google: { clientId: "client", clientSecret: "secret" },
  });
  const pushed = calls.find((call) => call.url.startsWith("https://api.push.apple.com/3/device/"));
  assert.ok(pushed, "catch-up must banner the newest inbox message after history expired");
  const alert = JSON.parse(pushed.body) as { aps: { alert: { title: string; body: string } }; threadId: string };
  assert.equal(alert.aps.alert.title, "Ada Lovelace");
  assert.equal(alert.aps.alert.body, "Lunch");
  assert.equal(alert.threadId, "t-new");
  assert.deepEqual(historyPatches(calls), [JSON.stringify({ history_id: "99" })]);
});

test("history 404 with an empty inbox catch-up advances the cursor", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; body: string }> = [];
  const fetch: (url: string, init?: RequestInit) => Promise<Response> = async (url, init) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, body });
    if (url.includes("/rest/v1/apns_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ token: TOKEN, refresh_token: "refresh", history_id: "10" }]), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "access" }), { status: 200 });
    if (url.includes("/history?")) return new Response(null, { status: 404 });
    if (url.includes("/messages?") && url.includes("labelIds=INBOX")) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    }
    return new Response(null, { status: 500 });
  };
  await notifyInboxChange({
    fetch,
    email: "a@b.co",
    historyId: "99",
    nowMs: NOW,
    hmacSecret: "hmac-secret-for-tests",
    store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" },
    apns: creds,
    google: { clientId: "client", clientSecret: "secret" },
  });
  assert.ok(calls.some((call) => call.url.includes("/messages?") && call.url.includes("labelIds=INBOX")), "catch-up must list the inbox");
  assert.deepEqual(historyPatches(calls), [JSON.stringify({ history_id: "99" })]);
  assert.equal(calls.some((call) => call.url.startsWith("https://api.push.apple.com/3/device/")), false);
});

test("a failed notice lookup does not advance the device history cursor", async () => {
  const creds = await credentials();
  const calls: Array<{ method: string; url: string; body: string }> = [];
  const fetch: (url: string, init?: RequestInit) => Promise<Response> = async (url, init) => {
    const method = init?.method ?? "GET";
    const body = String(init?.body ?? "");
    calls.push({ method, url, body });
    if (url.includes("/rest/v1/apns_devices?")) {
      if (method === "GET") {
        return new Response(JSON.stringify([{ token: TOKEN, refresh_token: "refresh", history_id: "10" }]), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "access" }), { status: 200 });
    if (url.includes("/history?")) return new Response(null, { status: 503 });
    return new Response(null, { status: 500 });
  };
  await notifyInboxChange({
    fetch,
    email: "a@b.co",
    historyId: "99",
    nowMs: NOW,
    hmacSecret: "hmac-secret-for-tests",
    store: { supabaseUrl: "https://abc.supabase.co", serviceKey: "service" },
    apns: creds,
    google: { clientId: "client", clientSecret: "secret" },
  });
  assert.deepEqual(historyPatches(calls), [], "a failed lookup must not skip the gap");
});

test("a hidden Updates label does not become an Apple banner", async () => {
  const fetch = async (input: string) => {
    const url = String(input);
    if (url.includes("/history?")) {
      return new Response(JSON.stringify({
        history: [{ messagesAdded: [{ message: { id: "m1", labelIds: ["INBOX", "CATEGORY_UPDATES", "UNREAD"] } }] }],
      }), { status: 200 });
    }
    if (url.includes("/messages/m1")) {
      return new Response(JSON.stringify({
        threadId: "t-park",
        labelIds: ["INBOX", "CATEGORY_UPDATES"],
        payload: { headers: [{ name: "From", value: "Parking Services <park@example.com>" }, { name: "Subject", value: "You're parked" }] },
      }), { status: 200 });
    }
    return new Response(null, { status: 500 });
  };
  const hidden = await newestMailNotice(fetch, "access", "10", ["CATEGORY_UPDATES"]);
  assert.equal(hidden, null);
  const shown = await newestMailNotice(fetch, "access", "10", []);
  assert.equal(shown?.threadId, "t-park");
});
