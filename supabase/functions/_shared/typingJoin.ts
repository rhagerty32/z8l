import { MAX_TYPING_ROOMS, typingChannelId, typingClaims, typingTopic } from "./channel.ts";
import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";
import { signHs256 } from "./jwt.ts";
import { jsonResponse } from "./register.ts";

export type TypingJoinDeps = {
  /** Google token to the verified account. Throws RelayError. The email is not put on the JWT. */
  verifyUser(token: string): Promise<{ email: string }>;
  nowSec(): number;
  /** Null when the HMAC or JWT secret is missing. */
  config: { hmacSecret: string; jwtSecret: string } | null;
  log?: (message: string) => void;
};

export type TypingRoomGrant = {
  /** The Message-ID the caller sent. Echoed so the app can map the opaque topic back. */
  id: string;
  channel: string;
  topic: string;
};

export type TypingJoinResult = {
  rooms: TypingRoomGrant[];
  jwt: string;
  /** Epoch seconds. */
  expiresAt: number;
};

/**
 * A shared typing id is an RFC Message-ID, not a Gmail thread id (`g:`). Gmail thread ids differ per
 * mailbox, so they cannot be the room two people meet in. Keep this in step with
 * `isSharedTypingId` in desktop/src/threadFingerprint.ts.
 */
export function isSharedTypingId(id: string): boolean {
  if (id.length < 3 || id.length > 200) return false;
  if (id.startsWith("g:")) return false;
  if (/\s/.test(id)) return false;
  return /^[\x21-\x7e]+$/.test(id);
}

/**
 * POST `{ ids: string[] }` with `Authorization: Bearer <the user's Google token>`.
 * Verifies the token, then returns a one-hour JWT that can send and receive typing broadcasts on the
 * opaque rooms for those Message-IDs. Two people who both have a message hash to the same room.
 */
export async function handleTypingJoin(request: Request, deps: TypingJoinDeps): Promise<Response> {
  if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
  try {
    const token = bearer(request.headers.get("authorization"));
    if (!deps.config) throw new RelayError(500, "relay is not configured");
    await deps.verifyUser(token);
    const ids = await readIds(request);
    if (ids.length === 0) throw new RelayError(400, "no shared message ids");
    const rooms: TypingRoomGrant[] = [];
    for (const id of ids) {
      const channel = await typingChannelId(id, deps.config.hmacSecret);
      rooms.push({ id, channel, topic: typingTopic(channel) });
    }
    const nowSec = deps.nowSec();
    const claims = typingClaims(rooms.map((room) => room.channel), nowSec);
    const result: TypingJoinResult = {
      rooms,
      jwt: await signHs256(claims, deps.config.jwtSecret),
      expiresAt: claims.exp as number,
    };
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof RelayError) {
      if (error.status >= 500) deps.log?.(`typing join failed (${error.status}): ${error.message}`);
      return jsonResponse(error.status, { error: error.message });
    }
    deps.log?.("typing join failed: unexpected error");
    return jsonResponse(500, { error: "internal error" });
  }
}

async function readIds(request: Request): Promise<string[]> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new RelayError(400, "invalid body");
  }
  if (text.length > 4000) throw new RelayError(400, "body too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new RelayError(400, "invalid body");
  }
  const raw = body && typeof body === "object" ? (body as { ids?: unknown }).ids : null;
  if (!Array.isArray(raw)) throw new RelayError(400, "invalid body");
  const ids: string[] = [];
  for (const item of raw) {
    if (ids.length >= MAX_TYPING_ROOMS) break;
    if (typeof item !== "string") continue;
    const id = item.trim().replace(/^<|>$/g, "").trim();
    if (!isSharedTypingId(id) || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}
