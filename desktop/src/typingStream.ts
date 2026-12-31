/**
 * Live typing (Labs, off by default): in a one-to-one thread, two people who
 * both opted in see each other's reply as it is written, before it is sent.
 *
 * This module is the pure gating/naming core. The transport is the existing
 * typing broadcast rooms (see electron/typingPresence.ts): the stream rides
 * its own room whose id is a SHA-256 of the two addresses plus the thread's
 * first Message-ID, handed to `typing-join` like any other room id, so the
 * server HMACs it again into the opaque `type:<hmac>` topic. Knowing a
 * Message-ID alone is not enough to find the stream room; you also need both
 * addresses. Draft text is plain text, capped, throttled by the caller, and
 * never persisted or logged by this feature.
 */

/** Most draft characters that ever leave the composer. Keep in step with electron/typingPresence.ts. */
export const STREAM_TEXT_CAP = 500;
/** Renderer throttle between stream updates while typing. Clears are immediate. */
export const STREAM_THROTTLE_MS = 300;
/** Room-id prefix. Main only lets text ride ids with this shape, never Message-ID rooms. */
export const STREAM_ROOM_PREFIX = "z8l-stream-v1.";

const STREAM_ROOM_ID = /^z8l-stream-v1\.[0-9a-f]{64}$/;

export function isStreamRoomId(id: string): boolean {
  return STREAM_ROOM_ID.test(id);
}

export function normalizeStreamEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

function isEmail(value: string): boolean {
  return value.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(value);
}

/**
 * The one other person in a pairwise thread, or null. Pairwise means exactly
 * one participant besides every self address, and the reply is addressed to
 * exactly that person with no Cc/Bcc. Anything else (group thread, added Cc,
 * a logging Bcc the caller did not filter, no counterpart) never streams.
 */
export function pairwiseCounterpart(input: {
  participantEmails: string[];
  selfEmails: Iterable<string>;
  addressing: { to: string[]; cc: string[]; bcc: string[] };
}): string | null {
  const self = new Set([...input.selfEmails].map(normalizeStreamEmail).filter(Boolean));
  if (self.size === 0) return null;
  const others = [
    ...new Set(
      input.participantEmails.map(normalizeStreamEmail).filter((email) => email && !self.has(email)),
    ),
  ];
  if (others.length !== 1) return null;
  const counterpart = others[0]!;
  if (!isEmail(counterpart)) return null;
  const to = [...new Set(input.addressing.to.map(normalizeStreamEmail).filter(Boolean))];
  const cc = input.addressing.cc.map(normalizeStreamEmail).filter(Boolean);
  const bcc = input.addressing.bcc.map(normalizeStreamEmail).filter(Boolean);
  if (to.length !== 1 || to[0] !== counterpart || cc.length > 0 || bcc.length > 0) return null;
  return counterpart;
}

/**
 * The seed both sides hash. Sorted addresses make it direction-independent;
 * the thread's first Message-ID (stable as the thread grows, present in both
 * mailboxes) binds the room to this conversation, so the same pair in a
 * different thread gets a different room.
 */
export function streamRoomSeed(selfEmail: string, counterpartEmail: string, rootMessageId: string): string | null {
  const self = normalizeStreamEmail(selfEmail);
  const other = normalizeStreamEmail(counterpartEmail);
  const root = rootMessageId.trim().replace(/^<|>$/g, "").trim();
  if (!isEmail(self) || !isEmail(other) || self === other) return null;
  if (root.length < 3 || root.length > 200 || /\s/.test(root)) return null;
  const [a, b] = [self, other].sort();
  return `z8l-live-typing:v1\n${a}\n${b}\n${root}`;
}

/** SHA-256 of the seed as a room id `typing-join` will accept. Null when WebCrypto is unavailable. */
export async function streamRoomId(
  selfEmail: string,
  counterpartEmail: string,
  rootMessageId: string,
): Promise<string | null> {
  const seed = streamRoomSeed(selfEmail, counterpartEmail, rootMessageId);
  if (!seed || typeof crypto === "undefined" || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${STREAM_ROOM_PREFIX}${hex}`;
}

/**
 * Plain text only, control characters stripped (newlines kept), capped at
 * STREAM_TEXT_CAP. Over the cap the tail wins behind an ellipsis, so the
 * ghost keeps following the newest words instead of freezing at character 500.
 */
export function sanitizeStreamText(raw: string): string {
  const clean = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length <= STREAM_TEXT_CAP) return clean;
  return `…${clean.slice(-(STREAM_TEXT_CAP - 1))}`;
}

export type StreamPeerLike = {
  email: string;
  to: string;
  text: string;
  ready: boolean;
  ids: string[];
};

/**
 * Both-sides opt-in, receiver side: render text only when this user opted in,
 * the stream is addressed to them, it claims to be from the thread's one
 * counterpart, and it arrived on this pair's stream room. Identity in the
 * payload is self-asserted (the relay JWT carries rooms, not an email), so
 * this check plus the unguessable room is the binding; see README.
 */
export function streamForThread<T extends StreamPeerLike>(input: {
  enabled: boolean;
  selfEmail: string;
  counterpart: string | null;
  roomId: string | null;
  streams: T[];
}): T | null {
  if (!input.enabled || !input.counterpart || !input.roomId) return null;
  const self = normalizeStreamEmail(input.selfEmail);
  const counterpart = normalizeStreamEmail(input.counterpart);
  if (!self || !counterpart) return null;
  return (
    input.streams.find(
      (stream) =>
        stream.ready &&
        normalizeStreamEmail(stream.email) === counterpart &&
        normalizeStreamEmail(stream.to) === self &&
        stream.ids.includes(input.roomId!),
    ) ?? null
  );
}

/** Sender side of both-sides opt-in: no text until the counterpart announced ready on this room. */
export function counterpartStreamReady(input: {
  enabled: boolean;
  selfEmail: string;
  counterpart: string | null;
  roomId: string | null;
  streams: StreamPeerLike[];
}): boolean {
  return streamForThread(input) !== null;
}
