import { utf8 } from "./b64.js";
import { RelayError } from "./errors.js";
import { signHs256, verifyHs256,             } from "./jwt.js";

/** `iss` on every token this relay mints. */
export const JWT_ISSUER = "z8l-relay";
/** `aud` of the listen token. A token for anything else is not accepted by gmail-listen. */
export const LISTEN_AUDIENCE = "z8l-listen";
export const TOKEN_TTL_SEC = 60 * 60;
/** A ping is only ever useful until the app next syncs. Keep it a week, then let Redis drop it. */
export const PING_TTL_SEC = 7 * 24 * 60 * 60;

export function normalizeEmail(email        )         {
  return email.trim().toLowerCase();
}

/**
 * Opaque channel id for a mailbox: 128 bits of HMAC-SHA256(server secret, email). Without the secret it
 * cannot be computed from, or reversed to, an address, so the Redis key and the token never contain one.
 */
export async function channelId(email        , hmacSecret        )                  {
  const key = await crypto.subtle.importKey("raw", utf8(hmacSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(`z8l-gmail-push:v1:${normalizeEmail(email)}`)));
  let hex = "";
  for (const byte of mac.slice(0, 16)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** The one Redis key a mailbox's pings live under. */
export function pingKey(channel        )         {
  return `z8l:ping:${channel}`;
}

export function listenClaims(channel        , nowSec        )         {
  return { iss: JWT_ISSUER, aud: LISTEN_AUDIENCE, chan: channel, iat: nowSec, exp: nowSec + TOKEN_TTL_SEC };
}

export function mintListenToken(channel        , nowSec        , jwtSecret        )                  {
  return signHs256(listenClaims(channel, nowSec), jwtSecret);
}

/**
 * The listen token is the only credential gmail-listen takes, and the channel is read from the verified
 * token, never from the request. So a caller can only ever read their own mailbox's ping.
 */
export async function channelFromListenToken(token        , jwtSecret        , nowSec        )                  {
  const claims = await verifyHs256(token, jwtSecret, nowSec);
  const chan = claims.chan;
  if (claims.iss !== JWT_ISSUER || claims.aud !== LISTEN_AUDIENCE || typeof chan !== "string" || !/^[0-9a-f]{32}$/.test(chan)) {
    throw new RelayError(401, "not a listen token");
  }
  return chan;
}
