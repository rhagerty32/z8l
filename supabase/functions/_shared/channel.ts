import { utf8 } from "./b64.ts";
import type { Claims } from "./jwt.ts";

/** `iss` on every token this relay mints. The RLS policy requires it. */
export const JWT_ISSUER = "z8l-relay";
export const TOKEN_TTL_SEC = 60 * 60;
export const TOPIC_PREFIX = "gmail:";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Opaque channel id for a mailbox: 128 bits of HMAC-SHA256(server secret, email). Without the secret it
 * cannot be computed from, or reversed to, an address, so channel names are unguessable.
 */
export async function channelId(email: string, hmacSecret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", utf8(hmacSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(`z8l-gmail-push:v1:${normalizeEmail(email)}`)));
  let hex = "";
  for (const byte of mac.slice(0, 16)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

export function topicFor(channel: string): string {
  return `${TOPIC_PREFIX}${channel}`;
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

/**
 * The join rule, in TypeScript. The same rule is enforced by the RLS policy in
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
