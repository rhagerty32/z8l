import { utf8 } from "./b64.ts";
import type { Claims } from "./jwt.ts";

/** `iss` on every token this relay mints. The RLS policy requires it. */
export const JWT_ISSUER = "z8l-relay";
export const TOKEN_TTL_SEC = 60 * 60;
export const TOPIC_PREFIX = "gmail:";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** How many typing rooms one JWT may name. Two open threads are 6 Message-IDs; 8 leaves a little room. */
export const MAX_TYPING_ROOMS = 8;
export const TYPING_TOPIC_PREFIX = "type:";

async function hmac128(secret: string, label: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(label)));
  let hex = "";
  for (const byte of mac.slice(0, 16)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Opaque channel id for a mailbox: 128 bits of HMAC-SHA256(server secret, email). Without the secret it
 * cannot be computed from, or reversed to, an address, so channel names are unguessable.
 */
export async function channelId(email: string, hmacSecret: string): Promise<string> {
  return hmac128(hmacSecret, `z8l-gmail-push:v1:${normalizeEmail(email)}`);
}

/**
 * Opaque typing room for one RFC Message-ID. Both mailboxes hash the same id to the same room, and neither
 * can derive the room from the id without the server secret. A different label from `channelId`, so a mailbox
 * channel and a typing room never collide.
 */
export async function typingChannelId(messageId: string, hmacSecret: string): Promise<string> {
  return hmac128(hmacSecret, `z8l-typing:v1:${messageId}`);
}

export function topicFor(channel: string): string {
  return `${TOPIC_PREFIX}${channel}`;
}

export function typingTopic(channel: string): string {
  return `${TYPING_TOPIC_PREFIX}${channel}`;
}

/** A UUID-shaped `sub`, because Postgres helpers like auth.uid() cast `sub` to uuid. */
export function subjectFor(channel: string): string {
  return `${channel.slice(0, 8)}-${channel.slice(8, 12)}-${channel.slice(12, 16)}-${channel.slice(16, 20)}-${channel.slice(20, 32)}`;
}

export function realtimeClaims(channel: string, nowSec: number): Claims {
  return {
    iss: JWT_ISSUER,
    aud: "authenticated",
    role: "authenticated",
    sub: subjectFor(channel),
    chan: channel,
    iat: nowSec,
    exp: nowSec + TOKEN_TTL_SEC,
  };
}

/** A JWT that may send and receive typing broadcasts on exactly these rooms. No mailbox `chan` claim. */
export function typingClaims(channels: string[], nowSec: number): Claims {
  if (channels.length === 0 || channels.length > MAX_TYPING_ROOMS) throw new Error("typing room count");
  if (!channels.every((id) => /^[0-9a-f]{32}$/.test(id))) throw new Error("typing room id");
  return {
    iss: JWT_ISSUER,
    aud: "authenticated",
    role: "authenticated",
    sub: subjectFor(channels[0]!),
    rooms: channels.join(","),
    iat: nowSec,
    exp: nowSec + TOKEN_TTL_SEC,
  };
}

/** Room ids named by a typing JWT. Anything malformed grants nothing. */
export function typingRoomIds(claims: Claims): string[] {
  const raw = claims.rooms;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_TYPING_ROOMS * 33) return [];
  const ids = raw.split(",");
  if (ids.length === 0 || ids.length > MAX_TYPING_ROOMS) return [];
  if (!ids.every((id) => /^[0-9a-f]{32}$/.test(id))) return [];
  return ids;
}

/**
 * The gmail join rule, in TypeScript. The same rule is enforced by the RLS policy in
 * supabase/migrations/20261128000000_gmail_push_channels.sql, and a test keeps the two in step:
 * a token may join exactly one topic, `gmail:<its own chan claim>`, and only to receive broadcasts.
 */
export function canJoin(claims: Claims, topic: string, extension = "broadcast", action: "select" | "insert" = "select"): boolean {
  if (action !== "select") return false;
  if (extension !== "broadcast") return false;
  if (claims.role !== "authenticated" || claims.iss !== JWT_ISSUER) return false;
  const chan = claims.chan;
  return typeof chan === "string" && /^[0-9a-f]{32}$/.test(chan) && topic === `${TOPIC_PREFIX}${chan}`;
}

/**
 * The typing join rule. The same rule is enforced by
 * supabase/migrations/20261208120000_typing_channels.sql. Send and receive are both allowed, and only on
 * `type:<id>` topics listed in the token's `rooms` claim. Presence is not allowed.
 */
export function canType(claims: Claims, topic: string, extension = "broadcast", action: "select" | "insert" = "select"): boolean {
  if (action !== "select" && action !== "insert") return false;
  if (extension !== "broadcast") return false;
  if (claims.role !== "authenticated" || claims.iss !== JWT_ISSUER) return false;
  if (!topic.startsWith(TYPING_TOPIC_PREFIX)) return false;
  const id = topic.slice(TYPING_TOPIC_PREFIX.length);
  if (!/^[0-9a-f]{32}$/.test(id)) return false;
  return typingRoomIds(claims).includes(id);
}
