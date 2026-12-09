import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  canJoin,
  canType,
  channelId,
  JWT_ISSUER,
  TOKEN_TTL_SEC,
  TOPIC_PREFIX,
  typingChannelId,
  TYPING_TOPIC_PREFIX,
} from "./channel.ts";
import { typingEnv } from "./env.ts";
import { verifyHs256 } from "./jwt.ts";
import { handleTypingJoin, isSharedTypingId } from "./typingJoin.ts";

const HMAC = "hmac-secret-for-tests";
const JWT_SECRET = "jwt-secret-for-tests";
const NOW_SEC = 1_800_000_000;
const MESSAGE = "CABc123@mail.example";

function deps(verify: () => Promise<{ email: string }> = async () => ({ email: "ryan@example.com" })) {
  return {
    verifyUser: verify,
    nowSec: () => NOW_SEC,
    config: { hmacSecret: HMAC, jwtSecret: JWT_SECRET },
  };
}

function request(body: unknown, token: string | null = "ya29.good", method = "POST") {
  return new Request("https://abc.supabase.co/functions/v1/typing-join", {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("typing join: two accounts get the same room for one Message-ID and a token that can send and receive there", async () => {
  const alice = await handleTypingJoin(request({ ids: [`<${MESSAGE}>`] }), deps(async () => ({ email: "Alice@Example.com" })));
  const bob = await handleTypingJoin(request({ ids: [MESSAGE] }), deps(async () => ({ email: "bob@example.com" })));
  assert.equal(alice.status, 200);
  assert.equal(bob.status, 200);
  const a = (await alice.json()) as { rooms: Array<{ id: string; channel: string; topic: string }>; jwt: string; expiresAt: number };
  const b = (await bob.json()) as { rooms: Array<{ id: string; channel: string; topic: string }>; jwt: string; expiresAt: number };
  assert.equal(a.rooms[0]!.id, MESSAGE, "brackets are stripped and the id is echoed");
  assert.equal(a.rooms[0]!.channel, b.rooms[0]!.channel);
  assert.equal(a.rooms[0]!.topic, `${TYPING_TOPIC_PREFIX}${a.rooms[0]!.channel}`);
  assert.equal(a.rooms[0]!.channel, await typingChannelId(MESSAGE, HMAC));
  assert.notEqual(a.rooms[0]!.channel, await channelId("alice@example.com", HMAC), "typing rooms are not mailbox channels");
  assert.notEqual(await typingChannelId(MESSAGE, "other-secret"), a.rooms[0]!.channel);
  assert.equal(a.expiresAt, NOW_SEC + TOKEN_TTL_SEC);
  const claims = await verifyHs256(a.jwt, JWT_SECRET, NOW_SEC);
  assert.equal(claims.iss, JWT_ISSUER);
  assert.equal(claims.rooms, a.rooms[0]!.channel);
  assert.equal(claims.chan, undefined, "a typing token cannot name a gmail channel");
  assert.ok(!JSON.stringify(claims).includes(MESSAGE), "the Message-ID is not inside the JWT");
  assert.ok(!JSON.stringify(claims).includes("example.com"), "the email is not inside the JWT");
  assert.equal(canType(claims, a.rooms[0]!.topic, "broadcast", "select"), true);
  assert.equal(canType(claims, a.rooms[0]!.topic, "broadcast", "insert"), true);
  assert.equal(canType(claims, a.rooms[0]!.topic, "presence", "select"), false);
  assert.equal(canJoin(claims, a.rooms[0]!.topic), false, "the gmail rule does not open typing rooms");
  assert.equal(canJoin(claims, `${TOPIC_PREFIX}${a.rooms[0]!.channel}`), false);
  const bobClaims = await verifyHs256(b.jwt, JWT_SECRET, NOW_SEC);
  assert.equal(canType(bobClaims, a.rooms[0]!.topic, "broadcast", "insert"), true, "bob can answer in alice's room");
});

test("typing join: a gmail token cannot type, and a typing token cannot see another message", async () => {
  const mailbox = await channelId("ryan@example.com", HMAC);
  const gmail = { iss: JWT_ISSUER, role: "authenticated", chan: mailbox };
  const room = await typingChannelId(MESSAGE, HMAC);
  assert.equal(canType(gmail, `${TYPING_TOPIC_PREFIX}${room}`, "broadcast", "select"), false);
  assert.equal(canType(gmail, `${TYPING_TOPIC_PREFIX}${room}`, "broadcast", "insert"), false);
  assert.equal(canJoin(gmail, `${TOPIC_PREFIX}${mailbox}`), true);
  const other = await typingChannelId("other@mail.example", HMAC);
  const claims = { iss: JWT_ISSUER, role: "authenticated", rooms: room };
  assert.equal(canType(claims, `${TYPING_TOPIC_PREFIX}${other}`), false);
  assert.equal(canType({ ...claims, rooms: `${room},not-hex` }, `${TYPING_TOPIC_PREFIX}${room}`), false, "one bad id voids the claim");
  assert.equal(canType({ ...claims, iss: "supabase" }, `${TYPING_TOPIC_PREFIX}${room}`), false);
});

test("typing join: rejects missing auth, bad bodies, gmail thread ids, and a relay that is not configured", async () => {
  assert.equal((await handleTypingJoin(request({ ids: [MESSAGE] }, null), deps())).status, 401);
  assert.equal((await handleTypingJoin(request(undefined, "ya29.good", "GET"), deps())).status, 405);
  assert.equal((await handleTypingJoin(request({ ids: [] }), deps())).status, 400);
  assert.equal((await handleTypingJoin(request({ ids: ["g:thread"] }), deps())).status, 400);
  assert.equal((await handleTypingJoin(request({}), deps())).status, 400);
  assert.equal((await handleTypingJoin(request("nope"), deps())).status, 400);
  const unconfigured = { ...deps(), config: null };
  const response = await handleTypingJoin(request({ ids: [MESSAGE] }), unconfigured);
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes(JWT_SECRET));
  assert.equal(isSharedTypingId("g:abc"), false);
  assert.equal(isSharedTypingId("ab"), false);
  assert.equal(isSharedTypingId("has space@x"), false);
});

test("typing join: keeps at most 8 ids and drops duplicates", async () => {
  const ids = Array.from({ length: 10 }, (_, i) => `m${i}@mail.example`);
  ids.push(ids[0]!);
  const response = await handleTypingJoin(request({ ids }), deps());
  assert.equal(response.status, 200);
  const body = (await response.json()) as { rooms: Array<{ id: string }> };
  assert.deepEqual(body.rooms.map((room) => room.id), ids.slice(0, 8));
});

test("typing env is ready without the Gmail watch topic", () => {
  const ready = typingEnv((name) => {
    const values: Record<string, string> = {
      GOOGLE_OAUTH_CLIENT_IDS: "123.apps.googleusercontent.com",
      RELAY_HMAC_SECRET: HMAC,
      RELAY_JWT_SECRET: JWT_SECRET,
    };
    return values[name];
  });
  assert.deepEqual(ready.config, { hmacSecret: HMAC, jwtSecret: JWT_SECRET });
  assert.equal(typingEnv(() => undefined).config, null);
});

test("the typing SQL migration grants send and receive on type: rooms only", () => {
  const sql = readFileSync(new URL("../../migrations/20261208120000_typing_channels.sql", import.meta.url), "utf8");
  const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  assert.match(code, /for select\s+to authenticated/i);
  assert.match(code, /for insert\s+to authenticated/i);
  assert.doesNotMatch(code, /for (update|delete|all)/i);
  assert.doesNotMatch(code, /alter table/i);
  assert.equal(code.match(/extension = 'broadcast'/g)?.length, 2);
  assert.equal(code.match(/auth\.jwt\(\) ->> 'iss'\) = 'z8l-relay'/g)?.length, 2);
  assert.match(code, /split_part\(\(select realtime\.topic\(\)\), ':', 1\) = 'type'/);
  assert.match(code, /auth\.jwt\(\) ->> 'rooms'/);
  assert.match(code, /\^\[0-9a-f\]\{32\}\$/);
  assert.equal(TYPING_TOPIC_PREFIX, "type:");
});
