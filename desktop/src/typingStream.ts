/**
 * Live typing (Labs, off by default): in any thread, participants who opted
 * in see each other's reply as it is written, before it is sent. In a
 * 10-person thread where 3 people use z8l with this on, typing streams to
 * the other two; everyone else receives nothing.
 *
 * Room design (privacy first, no server change):
 * - Visible participants are the thread's From/To/Cc addresses. Bcc is never
 *   in that set, so a Bcc'd person never joins, announces, sends, or
 *   receives, and is never named in a payload. Cc participants are visible
 *   and may opt in like anyone else.
 * - Group threads get one discovery room: SHA-256 of the root Message-ID
 *   plus the sorted visible participant set. It carries ready announcements
 *   only, never draft text (main enforces: text only rides payloads
 *   addressed to exactly one person). Adding a recipient to the thread
 *   changes the participant set, so the discovery room changes and ready
 *   must be re-announced there; a newly added composer recipient who is not
 *   yet a thread participant is never streamed to.
 * - Draft text rides pairwise rooms (SHA-256 of both addresses plus the
 *   root Message-ID), one copy per ready recipient in the draft's visible
 *   To/Cc audience. A reply-only draft in a group thread therefore never
 *   reaches opted-in participants who are not addressees, even at the
 *   transport level. No text is sent to anyone who has not announced ready
 *   (opted in, thread open) first.
 * - Viewers render only streams from visible participants, addressed to
 *   exactly themselves, on the pair room for that sender.
 *
 * Residual risk (same class as the typing dots): identity in a payload is
 * self-asserted by an authenticated z8l client that knows a room id, and
 * room ids are derivable by anyone who knows the root Message-ID and the
 * addresses — a former participant, or someone forwarded a copy, could
 * derive a pair/discovery room, listen, or spoof a participant. The
 * participant-set binding means a former participant is cut off from the
 * discovery room once the set changes, but pair rooms for a pair they know
 * remain derivable. Server-binding the payload email to the verified token
 * is the hardening step if that risk ever matters.
 *
 * Draft rich text is allowlist-sanitized, capped, throttled by the caller,
 * and never persisted or logged by this feature.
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

/** Most pair rooms joined at once (discovery + pairs + Message-ID rooms stay within the relay cap of 8). */
export const STREAM_PEER_CAP = 4;
/** Largest visible participant set that streams; bigger threads stay dots-only. */
export const STREAM_PARTICIPANT_CAP = 100;

function uniqueValidEmails(emails: Iterable<string>): string[] {
  return [...new Set([...emails].map(normalizeStreamEmail).filter(isEmail))];
}

/**
 * The thread's visible participants (From/To/Cc, sorted), or null when live
 * typing must stay off: fewer than two people, no self address among them
 * (for example we were only Bcc'd — never reveal or stream), or an
 * oversized thread. The caller filters logging-Bcc addresses out first;
 * Bcc addresses are never in participantEmails to begin with.
 */
export function visibleStreamParticipants(input: {
  participantEmails: string[];
  selfEmails: Iterable<string>;
}): string[] | null {
  const self = new Set(uniqueValidEmails(input.selfEmails));
  if (self.size === 0) return null;
  const participants = uniqueValidEmails(input.participantEmails).sort();
  if (participants.length < 2 || participants.length > STREAM_PARTICIPANT_CAP) return null;
  if (!participants.some((email) => self.has(email))) return null;
  return participants;
}

/**
 * Who this draft may stream to: visible To/Cc addressees who are already
 * thread participants, excluding self. Bcc is ignored entirely — never
 * streamed to, never named. A newly added recipient is not a participant
 * yet, so they get nothing until the sent mail makes them one (which also
 * changes the discovery room). Order follows the addressing, for the
 * pair-room cap.
 */
export function streamAudience(input: {
  addressing: { to: string[]; cc: string[]; bcc: string[] };
  selfEmails: Iterable<string>;
  participants: string[];
}): string[] {
  const self = new Set(uniqueValidEmails(input.selfEmails));
  const participantSet = new Set(input.participants);
  return uniqueValidEmails([...input.addressing.to, ...input.addressing.cc]).filter(
    (email) => !self.has(email) && participantSet.has(email),
  );
}

function validRootMessageId(rootMessageId: string): string | null {
  const root = rootMessageId.trim().replace(/^<|>$/g, "").trim();
  if (root.length < 3 || root.length > 200 || /\s/.test(root)) return null;
  return root;
}

async function hashRoomId(seed: string): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${STREAM_ROOM_PREFIX}${hex}`;
}

/**
 * The group discovery-room seed: root Message-ID plus the sorted visible
 * participant set, so every participant derives the same room and any
 * change to the set (a recipient added or dropped from the thread) moves
 * everyone to a fresh room where ready must be re-announced.
 */
export function groupReadyRoomSeed(participants: string[], rootMessageId: string): string | null {
  const root = validRootMessageId(rootMessageId);
  const sorted = uniqueValidEmails(participants).sort();
  if (!root || sorted.length < 3 || sorted.length > STREAM_PARTICIPANT_CAP) return null;
  return `z8l-live-typing:group-ready:v2\n${root}\n${sorted.join("\n")}`;
}

/** Discovery room id for a group thread. Null for 1:1 (pair room is the ready channel there). */
export async function groupReadyRoomId(
  participants: string[],
  rootMessageId: string,
): Promise<string | null> {
  const seed = groupReadyRoomSeed(participants, rootMessageId);
  return seed ? hashRoomId(seed) : null;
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
  const root = validRootMessageId(rootMessageId);
  if (!isEmail(self) || !isEmail(other) || self === other || !root) return null;
  const [a, b] = [self, other].sort();
  return `z8l-live-typing:v1\n${a}\n${b}\n${root}`;
}

/** SHA-256 of the pair seed as a room id `typing-join` will accept. Null when WebCrypto is unavailable. */
export async function streamRoomId(
  selfEmail: string,
  counterpartEmail: string,
  rootMessageId: string,
): Promise<string | null> {
  const seed = streamRoomSeed(selfEmail, counterpartEmail, rootMessageId);
  return seed ? hashRoomId(seed) : null;
}

/**
 * Plain text only, control characters stripped (newlines kept), capped at
 * STREAM_TEXT_CAP. Over the cap the tail wins behind an ellipsis, so the
 * ghost keeps following the newest words instead of freezing at character 500.
 */

/** Most sanitized rich-text HTML that ever rides a stream room. */
export const STREAM_HTML_CAP = 6000;
const STREAM_ALLOWED_TAGS = new Set([
  "a", "b", "blockquote", "br", "code", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "i", "li", "ol", "p", "pre", "s", "span", "strike", "strong", "u", "ul",
]);
const STREAM_DROP_BLOCKS = /<(script|style|iframe|object|embed|form|button|textarea|select|svg|math|template|head|title|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

function decodeStreamEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16) || 0)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Math.min(0x10ffff, parseInt(dec, 10) || 0)))
    .replace(/&nbsp;/gi, "\u00a0").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
}
function escapeStreamText(value: string): string {
  return decodeStreamEntities(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeStreamAttr(value: string): string {
  return escapeStreamText(value).replace(/"/g, "&quot;");
}
function safeStreamHref(raw: string): string | null {
  const href = decodeStreamEntities(raw).replace(/[\u0000-\u0020\u007f]/g, "");
  return /^(https?:\/\/|mailto:)/i.test(href) && href.length <= 1000 ? href : null;
}
function safeStreamStyle(raw: string): string {
  const allowed = new Set([
    "background-color", "color", "font-family", "font-size", "font-style", "font-weight",
    "text-align", "text-decoration", "text-decoration-line",
  ]);
  const out: string[] = [];
  for (const part of decodeStreamEntities(raw).split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (!allowed.has(prop) || !value || value.length > 100) continue;
    if (/url\s*\(|expression|javascript:|[<>{}\\]/i.test(value)) continue;
    if (!/^[a-z0-9\s#.,%()+\-]+$/i.test(value)) continue;
    out.push(`${prop}:${value}`);
  }
  return out.join(";");
}

/**
 * Allowlist-sanitize rich draft HTML for the wire and again before render.
 * Formatting, links, lists, quotes, code, headings and line breaks survive;
 * scripts, event handlers, images, classes/ids and unsafe URLs/styles do not.
 * Output is balanced and capped, so a truncated stream is still valid HTML.
 */
export function sanitizeStreamHtml(raw: string): string {
  const source = raw.replace(/<!--[\s\S]*?-->/g, "").replace(STREAM_DROP_BLOCKS, "");
  const tokens = source.match(/<[^>]*>|[^<]+|</g) ?? [];
  const stack: string[] = [];
  let out = "";
  let visible = "";
  for (const token of tokens) {
    if (out.length >= STREAM_HTML_CAP) break;
    if (!token.startsWith("<") || token === "<") {
      const text = escapeStreamText(token);
      const room = STREAM_HTML_CAP - out.length;
      out += text.slice(0, room);
      visible += decodeStreamEntities(token);
      continue;
    }
    const match = token.match(/^<\s*(\/?)\s*([a-z][a-z0-9-]*)\b([^>]*)>$/i);
    if (!match) continue;
    const closing = match[1] === "/";
    const tag = match[2]!.toLowerCase();
    const attrs = match[3] ?? "";
    if (!STREAM_ALLOWED_TAGS.has(tag)) continue;
    if (closing) {
      const at = stack.lastIndexOf(tag);
      if (at < 0) continue;
      while (stack.length > at) out += `</${stack.pop()}>`;
      continue;
    }
    if (tag === "br") { out += "<br>"; visible += "\n"; continue; }
    let attrText = "";
    const style = attrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const cleanStyle = style ? safeStreamStyle(style[1] ?? style[2] ?? style[3] ?? "") : "";
    if (cleanStyle) attrText += ` style="${escapeStreamAttr(cleanStyle)}"`;
    if (tag === "a") {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const href = hrefMatch ? safeStreamHref(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : null;
      if (href) attrText += ` href="${escapeStreamAttr(href)}" target="_blank" rel="noreferrer noopener"`;
    }
    const open = `<${tag}${attrText}>`;
    if (out.length + open.length > STREAM_HTML_CAP) break;
    out += open;
    if (!/\/\s*$/.test(attrs)) stack.push(tag);
    else out += `</${tag}>`;
  }
  if (!visible.replace(/\u00a0/g, " ").trim()) return "";
  if (out.length >= STREAM_HTML_CAP) out = out.slice(0, STREAM_HTML_CAP) + "…";
  while (stack.length) out += `</${stack.pop()}>`;
  return out.trim();
}

/** Legacy/plain stream text as safe rich HTML, preserving every newline. */
export function streamHtmlFromText(raw: string): string {
  const clean = sanitizeStreamText(raw);
  return clean ? escapeStreamText(clean).replace(/\n/g, "<br>") : "";
}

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
  name?: string;
  /** Addressees. Draft text only ever rides a single-addressee payload. */
  to: string[];
  html: string;
  ready: boolean;
  /** Sender queued the send; html is final and held until the real message lands. */
  sent?: boolean;
  ids: string[];
};

/** How long a sent ghost waits for the real message before giving up. */
export const GHOST_HOLD_MS = 30_000;

export type HeldGhost = {
  email: string;
  name: string;
  html: string;
  /** Sender message ids already in the thread when the hold began. */
  baselineIds: string[];
  expiresAt: number;
};

export type HeldGhostState = {
  held: HeldGhost[];
  /** email|html holds that timed out, so a still-broadcasting sender cannot resurrect them. */
  expired: string[];
};

/**
 * Receiver-side ghost hold: when a sender queues a send, their stream
 * flips to `sent` with the final text. The ghost stays put — no
 * disappear/reappear — until a new message from that sender lands in the
 * thread (reported in `replacedIds` so it can fade to full opacity in
 * place), the sender starts a new draft, or GHOST_HOLD_MS passes.
 */
export function nextHeldGhosts(
  prev: HeldGhostState,
  streams: StreamPeerLike[],
  messages: Array<{ id: string; from: string }>,
  now: number,
): HeldGhostState & { replacedIds: string[] } {
  const held = new Map(prev.held.map((ghost) => [ghost.email, ghost]));
  const expired = new Set(prev.expired);
  const replacedIds: string[] = [];
  const sentKeys = new Set<string>();
  for (const stream of streams) {
    if (!stream.html) continue;
    const email = normalizeStreamEmail(stream.email);
    if (!stream.sent) {
      held.delete(email);
      continue;
    }
    const key = `${email}|${stream.html}`;
    sentKeys.add(key);
    if (expired.has(key)) continue;
    const existing = held.get(email);
    held.set(email, {
      email,
      name: stream.name ?? existing?.name ?? email,
      html: stream.html,
      baselineIds:
        existing?.baselineIds ??
        messages.filter((m) => normalizeStreamEmail(m.from) === email).map((m) => m.id),
      expiresAt: existing && existing.html === stream.html ? existing.expiresAt : now + GHOST_HOLD_MS,
    });
  }
  for (const ghost of [...held.values()]) {
    const landed = messages.find(
      (m) => normalizeStreamEmail(m.from) === ghost.email && !ghost.baselineIds.includes(m.id),
    );
    if (landed) {
      held.delete(ghost.email);
      replacedIds.push(landed.id);
      continue;
    }
    if (now >= ghost.expiresAt) {
      held.delete(ghost.email);
      expired.add(`${ghost.email}|${ghost.html}`);
    }
  }
  return {
    held: [...held.values()].sort((a, b) => a.email.localeCompare(b.email)),
    expired: [...expired].filter((key) => sentKeys.has(key)),
    replacedIds,
  };
}

type StreamGate = {
  enabled: boolean;
  selfEmails: Iterable<string>;
  participants: string[] | null;
  /** Group discovery room; null in a 1:1 thread. */
  readyRoomId: string | null;
  /** Pair room id per other participant email. */
  pairRoomIds: ReadonlyMap<string, string>;
  streams: StreamPeerLike[];
};

function gateSets(input: StreamGate): { self: Set<string>; participants: Set<string> } | null {
  if (!input.enabled || !input.participants) return null;
  const self = new Set(uniqueValidEmails(input.selfEmails));
  const participants = new Set(input.participants);
  if (self.size === 0 || ![...self].some((email) => participants.has(email))) return null;
  return { self, participants };
}

/**
 * Opted-in peers currently ready in this thread: participants (never self,
 * never a Bcc or outsider) who announced ready — on the discovery room in a
 * group, or on the pair room in a 1:1 — addressed to us. No draft text is
 * sent to anyone not in this set, and the composer icon counts it.
 */
export function readyStreamPeers(input: StreamGate): string[] {
  const gate = gateSets(input);
  if (!gate) return [];
  const ready = new Set<string>();
  for (const stream of input.streams) {
    if (!stream.ready) continue;
    const email = normalizeStreamEmail(stream.email);
    if (!gate.participants.has(email) || gate.self.has(email)) continue;
    const addressedToSelf = stream.to.some((to) => gate.self.has(normalizeStreamEmail(to)));
    if (!addressedToSelf) continue;
    const onDiscovery = input.readyRoomId !== null && stream.ids.includes(input.readyRoomId);
    const pairRoom = input.pairRoomIds.get(email);
    const onPair = pairRoom !== undefined && stream.ids.includes(pairRoom);
    // In a group, ready means the discovery announcement; a pair-room entry
    // alone (stale set, spoof) does not count. In a 1:1 the pair room is it.
    if (input.readyRoomId !== null ? onDiscovery : onPair) ready.add(email);
  }
  return [...ready].sort();
}

/**
 * Every live stream to render as a ghost: from a visible participant, on
 * that sender's pair room, addressed to exactly us. Multiple simultaneous
 * typists each get a ghost. Anything else — outsider, Bcc-only sender,
 * multi-addressee payload, wrong room, opt-out, paused — renders nothing.
 */
export function streamsForThread<T extends StreamPeerLike>(input: StreamGate & { streams: T[] }): T[] {
  const gate = gateSets(input);
  if (!gate) return [];
  const bySender = new Map<string, T>();
  for (const stream of input.streams) {
    if (!stream.ready || !stream.html) continue;
    const email = normalizeStreamEmail(stream.email);
    if (!gate.participants.has(email) || gate.self.has(email)) continue;
    if (stream.to.length !== 1 || !gate.self.has(normalizeStreamEmail(stream.to[0]!))) continue;
    const pairRoom = input.pairRoomIds.get(email);
    if (!pairRoom || !stream.ids.includes(pairRoom)) continue;
    bySender.set(email, stream);
  }
  return [...bySender.values()].sort((a, b) =>
    normalizeStreamEmail(a.email).localeCompare(normalizeStreamEmail(b.email)),
  );
}

export type LiveTypingIconState = "waiting" | "ready" | "streaming" | "paused";

/** Composer icon state: paused wins, then actively streaming, then ready peers, else waiting. */
export function liveTypingIconState(input: {
  paused: boolean;
  readyCount: number;
  streaming: boolean;
}): LiveTypingIconState {
  if (input.paused) return "paused";
  if (input.streaming && input.readyCount > 0) return "streaming";
  return input.readyCount > 0 ? "ready" : "waiting";
}
