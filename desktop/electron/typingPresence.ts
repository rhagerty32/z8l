import type { Clock } from "./gmailQuota.js";
import type { RelayConfig } from "./relayConfig.js";
import type { RealtimeChannel } from "./relayRealtime.js";

/** While a draft has text, say so about this often. Receivers drop a typer after `TYPING_STALE_MS`. */
export const TYPING_PULSE_MS = 2_000;
export const TYPING_STALE_MS = 5_000;
const TOKEN_LEAD_MS = 10 * 60 * 1000;
const RETRY_MS = 15_000;
/** Coalesce Message-ID changes while a thread is still loading. */
export const TYPING_JOIN_DEBOUNCE_MS = 400;
/** Matches MAX_TYPING_ROOMS in the relay. One thread sends at most 3 Message-IDs. */
const MAX_ROOMS = 8;

export type TypingPeer = {
  email: string;
  name: string;
  /** RFC Message-IDs of the rooms we heard them on. */
  ids: string[];
};

/**
 * Live typing (Labs, opt-in): a participant's unsent reply text, heard on a
 * pairwise stream room, or their ready announcement on a group discovery
 * room. `to` is who it is addressed to; draft text only ever rides a
 * single-addressee payload, and the renderer only shows it to that person,
 * from a visible thread participant. Never persisted or logged here.
 */
export type TypingStreamPeer = {
  email: string;
  name: string;
  to: string[];
  html: string;
  ready: boolean;
  /** Sender queued the send; html is the final text, held until the real message lands. */
  sent?: boolean;
  /** The stream room id we heard them on. */
  ids: string[];
};

export type TypingSnapshot = {
  typers: TypingPeer[];
  streams: TypingStreamPeer[];
};

/** Most draft characters that ever ride a stream room. Keep in step with src/typingStream.ts. */
export const STREAM_TEXT_CAP = 500;
const STREAM_ROOM_ID = /^z8l-stream-v1\.[0-9a-f]{64}$/;

export function isStreamRoomId(id: string): boolean {
  return STREAM_ROOM_ID.test(id);
}

/** Plain text, capped. Applied on the way out and on the way in. */
export function sanitizeStreamText(raw: string): string {
  const clean = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length <= STREAM_TEXT_CAP) return clean;
  return `…${clean.slice(-(STREAM_TEXT_CAP - 1))}`;
}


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

type StreamView = {
  /** Stream room id (`z8l-stream-v1.<sha256>`), never a Message-ID. */
  id: string;
  /** Addressees. `html` is only ever non-empty for exactly one addressee. */
  to: string[];
  html: string;
  ready: boolean;
  sent: boolean;
};

type View = {
  ids: string[];
  typing: boolean;
  email: string;
  name: string;
  /** Discovery announcement plus one pair room per ready peer (capped). */
  streams: StreamView[];
};

type Room = {
  id: string;
  channel: string;
  topic: string;
};

type Typer = {
  email: string;
  name: string;
  ids: Set<string>;
  at: number;
};

type Streamer = {
  email: string;
  name: string;
  to: string[];
  html: string;
  ready: boolean;
  sent: boolean;
  roomId: string;
  at: number;
};

export type TypingDeps = {
  config(): RelayConfig | null;
  accessToken(force?: boolean): Promise<string>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  clock: Clock;
  onChange(snapshot: TypingSnapshot): void;
  log?: (message: string) => void;
};

const CHANNEL = /^[0-9a-f]{32}$/;

/**
 * An RFC Message-ID, not a Gmail thread id. Keep this in step with
 * `isSharedTypingId` in supabase/functions/_shared/typingJoin.ts and desktop/src/threadFingerprint.ts.
 */
export function isSharedTypingId(id: string): boolean {
  if (id.length < 3 || id.length > 200) return false;
  if (id.startsWith("g:")) return false;
  if (/\s/.test(id)) return false;
  return /^[\x21-\x7e]+$/.test(id);
}

export function typingBroadcast(payload: unknown): {
  email: string;
  name: string;
  on: boolean;
  ready: boolean;
  sent: boolean;
  to: string[];
  html: string;
} | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as {
    email?: unknown;
    name?: unknown;
    on?: unknown;
    ready?: unknown;
    sent?: unknown;
    to?: unknown;
    text?: unknown;
    html?: unknown;
  };
  if (typeof body.email !== "string") return null;
  const email = body.email.trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  if (typeof body.name !== "string" || body.name.length > 80) return null;
  if (typeof body.on !== "boolean") return null;
  const name = body.name.replace(/[\u0000-\u001f]/g, "").trim();
  // Stream fields only mean anything on a stream room (see note()). A dots
  // payload carries none of them, so text can never ride a Message-ID room.
  // Older builds send `to` as one string; group builds send an array.
  const rawTo = Array.isArray(body.to) ? body.to : typeof body.to === "string" ? [body.to] : [];
  const to = [
    ...new Set(
      rawTo
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(item)),
    ),
  ].slice(0, 100);
  const rawHtml =
    typeof body.html === "string"
      ? sanitizeStreamHtml(body.html)
      : typeof body.text === "string"
        ? streamHtmlFromText(body.text)
        : "";
  return {
    email,
    name,
    on: body.on,
    ready: body.ready === true,
    sent: body.sent === true && to.length === 1 && rawHtml.length > 0,
    to,
    // Invariant: draft text only ever rides a payload addressed to exactly
    // one person (a pair room). Group discovery announcements carry none,
    // and a multi-addressee payload's text is dropped here, in main.
    html: to.length === 1 ? rawHtml : "",
  };
}

/**
 * Typing bubbles over the Gmail relay's Realtime socket. Opening a thread joins one private room per
 * shared Message-ID (`type:<hmac>`). The room name is minted by `typing-join`, so two people on any
 * network who both have that message meet there. The app broadcasts `{email, name, on}` while a draft
 * has text. Mail pings stay on the mailbox channel; a rejected typing room does not drop them.
 *
 * Live typing (Labs, off by default, opt-in per Mac) works in any thread.
 * A group thread gets one discovery room (SHA-256 of the root Message-ID
 * plus the sorted visible From/To/Cc participant set; Bcc is never in it)
 * carrying ready announcements only. Draft text rides pairwise rooms
 * (SHA-256 of both addresses plus the root Message-ID), one copy per ready
 * recipient in the draft's visible To/Cc audience, so a reply-only draft
 * never reaches opted-in non-addressees. Only stream-shaped room ids ever
 * carry text, and only in single-addressee payloads (enforced above and in
 * readStreamViews); Message-ID rooms keep carrying dots only. `ready` is
 * the opt-in announcement: the renderer sends no text to anyone who has not
 * announced ready, and only renders text from a visible participant
 * addressed to itself on that sender's pair room. The relay JWT binds
 * rooms, not identity — `email` in a payload is self-asserted by an
 * authenticated z8l client that knows the room id, so the unguessable rooms
 * plus the renderer's participant check are the binding. Someone who knows
 * the root Message-ID and the addresses (a former participant, a forwarded
 * copy) could derive a room and listen or spoof; changing the participant
 * set moves the discovery room. Stream text is never persisted or logged.
 */
export function createTypingPresence(deps: TypingDeps) {
  let channel: RealtimeChannel | null = null;
  const views = new Map<number, View>();
  let rooms: Room[] = [];
  let roomsKey = "";
  let jwt = "";
  let expiresAt = 0;
  const joined = new Set<string>();
  const announced = new Set<string>();
  const typers = new Map<string, Typer>();
  const streamers = new Map<string, Streamer>();
  /** Last stream payload announced per sender window, so removals can retract it. */
  const streamAnnounced = new Map<
    string,
    { senderId: number; id: string; to: string[]; html: string; ready: boolean; sent: boolean }
  >();
  let lastSpeaker = { email: "", name: "" };
  let retryAt = 0;
  let generation = 0;
  let busy = false;
  let queued = false;
  let queuedForce = false;
  let snapshot: TypingSnapshot = { typers: [], streams: [] };
  let pulseTimer: ReturnType<typeof setInterval> | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  let timersArmed = false;
  let lastLog = "";
  let joinWait: Promise<void> | null = null;
  let grantedRooms: Room[] = [];

  function logOnce(message: string): void {
    if (message === lastLog) return;
    lastLog = message;
    deps.log?.(message);
  }

  function emit(): void {
    const next: TypingSnapshot = {
      typers: [...typers.values()]
        .map((hit) => ({ email: hit.email, name: hit.name, ids: [...hit.ids].sort() }))
        .sort((a, b) => a.email.localeCompare(b.email)),
      streams: [...streamers.values()]
        .map((hit) => ({
          email: hit.email,
          name: hit.name,
          to: [...hit.to],
          html: hit.html,
          ready: hit.ready,
          sent: hit.sent,
          ids: [hit.roomId],
        }))
        .sort((a, b) => a.email.localeCompare(b.email)),
    };
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    deps.onChange(snapshot);
  }

  function speaker(): { email: string; name: string } {
    for (const view of views.values()) {
      if (view.typing && view.email.includes("@")) {
        lastSpeaker = { email: view.email, name: view.name || view.email };
        return lastSpeaker;
      }
    }
    for (const view of views.values()) {
      if (view.email.includes("@")) {
        lastSpeaker = { email: view.email, name: view.name || view.email };
        return lastSpeaker;
      }
    }
    return lastSpeaker;
  }

  function isSelf(email: string): boolean {
    const key = email.trim().toLowerCase();
    for (const view of views.values()) {
      if (view.email.toLowerCase() === key) return true;
    }
    return false;
  }

  function pushId(out: string[], id: string): void {
    if (out.length >= MAX_ROOMS || out.includes(id) || !isSharedTypingId(id)) return;
    out.push(id);
  }

  /** Rooms to join: the thread being typed in first, then stream rooms, then any open thread, capped at 8. */
  function desiredIds(): string[] {
    const out: string[] = [];
    for (const view of views.values()) {
      if (!view.typing) continue;
      for (const id of view.ids) pushId(out, id);
    }
    for (const view of views.values()) {
      for (const stream of view.streams) pushId(out, stream.id);
    }
    for (const view of views.values()) {
      for (const id of view.ids) pushId(out, id);
    }
    return out;
  }

  function typingIds(): Set<string> {
    const out = new Set<string>();
    for (const view of views.values()) {
      if (!view.typing) continue;
      for (const id of view.ids) {
        if (isSharedTypingId(id)) out.add(id);
      }
    }
    return out;
  }

  function roomFor(id: string): Room | undefined {
    return rooms.find((room) => room.id === id);
  }

  function sendFlag(id: string, on: boolean, email: string, name: string): void {
    const room = roomFor(id);
    if (!room || !channel || !joined.has(room.topic) || !email.includes("@")) return;
    channel.broadcastRoom(room.topic, "typing", { email, name: name || email, on });
  }

  function sendStream(id: string, payload: Record<string, unknown>): void {
    const room = roomFor(id);
    if (!room || !channel || !joined.has(room.topic)) return;
    channel.broadcastRoom(room.topic, "typing", payload);
  }

  function publish(force: boolean): void {
    const who = speaker();
    const want = typingIds();
    for (const id of [...announced]) {
      if (want.has(id)) continue;
      sendFlag(id, false, who.email, who.name);
      announced.delete(id);
    }
    for (const id of want) {
      const room = roomFor(id);
      if (!room || !joined.has(room.topic)) continue;
      if (!force && announced.has(id)) continue;
      sendFlag(id, true, who.email, who.name);
      announced.add(id);
    }
    publishStreams(force);
  }

  /**
   * Stream rooms: announce ready + current text, retract on removal. Text
   * changes arrive via setView (renderer-throttled); the 2s pulse re-sends
   * so a counterpart who opens the thread mid-draft catches up and the
   * receiver's stale sweep stays fed. A clear (empty text, ready off, view
   * gone) goes out immediately, before any room leave.
   */
  function publishStreams(force: boolean): void {
    const wanted = new Map<string, { view: View; stream: StreamView }>();
    for (const [senderId, view] of views) {
      for (const stream of view.streams) wanted.set(`${senderId}|${stream.id}`, { view, stream });
    }
    for (const [key, prev] of [...streamAnnounced]) {
      const next = wanted.get(key);
      if (next && next.stream.to.join("\n") === prev.to.join("\n")) continue;
      const view = views.get(prev.senderId);
      const who = view && view.email.includes("@") ? view : speaker();
      sendStream(prev.id, {
        email: who.email,
        name: who.name || who.email,
        on: false,
        ready: false,
        sent: false,
        to: prev.to.length === 1 ? prev.to[0] : prev.to,
        html: "",
      });
      streamAnnounced.delete(key);
    }
    for (const [key, { view, stream }] of wanted) {
      if (!view.email.includes("@")) continue;
      const room = roomFor(stream.id);
      if (!room || !joined.has(room.topic)) continue;
      const prev = streamAnnounced.get(key);
      const changed =
        !prev ||
        prev.to.join("\n") !== stream.to.join("\n") ||
        prev.html !== stream.html ||
        prev.ready !== stream.ready ||
        prev.sent !== stream.sent;
      if (!force && !changed) continue;
      sendStream(stream.id, {
        email: view.email,
        name: view.name || view.email,
        on: stream.html.length > 0,
        ready: stream.ready,
        sent: stream.sent,
        to: stream.to.length === 1 ? stream.to[0] : stream.to,
        html: stream.html,
      });
      streamAnnounced.set(key, {
        senderId: Number(key.split("|")[0]),
        id: stream.id,
        to: [...stream.to],
        html: stream.html,
        ready: stream.ready,
        sent: stream.sent,
      });
    }
  }

  /** Leave only rooms outside `keep` (topics). Kept rooms stay joined. */
  function leaveSocketRooms(keep: ReadonlySet<string> = new Set()): void {
    for (const room of rooms) {
      if (keep.has(room.topic)) continue;
      channel?.leaveRoom(room.topic);
      joined.delete(room.topic);
    }
  }

  function note(messageId: string, payload: unknown): void {
    const body = typingBroadcast(payload);
    if (!body || isSelf(body.email)) return;
    if (isStreamRoomId(messageId)) {
      noteStream(messageId, body);
      return;
    }
    const key = body.email.toLowerCase();
    if (!body.on) {
      const hit = typers.get(key);
      if (!hit) return;
      hit.ids.delete(messageId);
      if (hit.ids.size === 0) typers.delete(key);
      emit();
      return;
    }
    const hit = typers.get(key) ?? { email: body.email, name: body.name || body.email, ids: new Set<string>(), at: 0 };
    hit.email = body.email;
    hit.name = body.name || hit.name;
    hit.ids.add(messageId);
    hit.at = deps.clock.now();
    typers.set(key, hit);
    emit();
  }

  function noteStream(
    roomId: string,
    body: { email: string; name: string; ready: boolean; sent: boolean; to: string[]; html: string },
  ): void {
    const key = `${body.email.toLowerCase()}|${roomId}`;
    if (!body.ready || body.to.length === 0) {
      if (streamers.delete(key)) emit();
      return;
    }
    streamers.set(key, {
      email: body.email,
      name: body.name || body.email,
      to: [...body.to],
      html: body.html,
      ready: true,
      sent: body.sent,
      roomId,
      at: deps.clock.now(),
    });
    emit();
  }

  function ensureJoined(): void {
    if (!channel || !jwt) return;
    for (const room of rooms) {
      if (joined.has(room.topic)) continue;
      const messageId = room.id;
      const topic = room.topic;
      channel.joinRoom({
        topic,
        jwt,
        onJoined: () => {
          joined.add(topic);
          publish(true);
        },
        onLeft: (reason) => {
          joined.delete(topic);
          announced.delete(messageId);
          retryAt = deps.clock.now() + RETRY_MS;
          logOnce(`typing room closed: ${reason}`);
        },
        onBroadcast: (event, payload) => {
          if (event !== "typing") return;
          note(messageId, payload);
        },
      });
    }
  }

  async function registerRooms(config: RelayConfig, ids: string[]): Promise<{ rooms: Room[]; jwt: string; expiresAt: number }> {
    const post = async (force: boolean): Promise<Response> => {
      const token = await deps.accessToken(force);
      return deps.fetch(`${config.functionsUrl}/typing-join`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          apikey: config.anonKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({ ids }),
      });
    };
    let response = await post(false);
    if (response.status === 401) response = await post(true);
    if (!response.ok) throw new Error(`typing register failed (${response.status})`);
    return parseRooms(await response.json(), ids);
  }

  async function syncOnce(force: boolean): Promise<void> {
    const ids = desiredIds();
    const key = [...ids].sort().join("\n");
    const config = deps.config();
    if (!config || !channel) return;
    if (ids.length === 0) {
      generation += 1;
      const who = speaker();
      for (const id of [...announced]) sendFlag(id, false, who.email, who.name);
      announced.clear();
      publishStreams(true);
      streamAnnounced.clear();
      leaveSocketRooms();
      rooms = [];
      roomsKey = "";
      grantedRooms = [];
      jwt = "";
      expiresAt = 0;
      return;
    }
    const fresh = jwt !== "" && expiresAt * 1000 - deps.clock.now() > TOKEN_LEAD_MS;
    const reused = ids.map((id) => grantedRooms.find((room) => room.id === id));
    if (!force && fresh && reused.every((room): room is Room => Boolean(room))) {
      roomsKey = key;
      rooms = reused;
      ensureJoined();
      return;
    }
    if (!force && key === roomsKey && fresh) {
      ensureJoined();
      return;
    }
    const gen = ++generation;
    let result: { rooms: Room[]; jwt: string; expiresAt: number };
    try {
      result = await registerRooms(config, ids);
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      const status = /failed \((\d+)\)/.exec(message)?.[1];
      // 404 means typing-join is not deployed yet. Don't hammer it.
      retryAt = deps.clock.now() + (status === "404" || status === "403" ? 15 * 60 * 1000 : RETRY_MS);
      logOnce(`typing register failed: ${message}`);
      return;
    }
    if (gen !== generation || !channel) return;
    if ([...desiredIds()].sort().join("\n") !== key) return;
    lastLog = "";
    const keep = new Set(ids);
    const who = speaker();
    for (const id of [...announced]) {
      if (keep.has(id)) continue;
      sendFlag(id, false, who.email, who.name);
      announced.delete(id);
    }
    // Diff, never churn: sending adds a Message-ID room, and leaving +
    // rejoining the unchanged stream room let the server's stale phx_close
    // kill the fresh join — ready announcements stopped crossing and both
    // sides fell back to waiting dots until the retry.
    leaveSocketRooms(new Set(result.rooms.map((room) => room.topic)));
    rooms = result.rooms;
    jwt = result.jwt;
    expiresAt = result.expiresAt;
    roomsKey = key;
    grantedRooms = result.rooms;
    retryAt = 0;
    ensureJoined();
  }

  function requestJoin(force: boolean): void {
    if (force || desiredIds().length === 0) {
      joinWait = null;
      void syncJoin(force);
      return;
    }
    if (joinWait) return;
    joinWait = deps.clock.sleep(TYPING_JOIN_DEBOUNCE_MS).then(() => {
      joinWait = null;
      void syncJoin(false);
    });
  }

  async function syncJoin(force: boolean): Promise<void> {
    if (busy) {
      queued = true;
      queuedForce = queuedForce || force;
      return;
    }
    busy = true;
    try {
      let forceNow = force;
      do {
        queued = false;
        const useForce = forceNow || queuedForce;
        queuedForce = false;
        forceNow = false;
        await syncOnce(useForce);
      } while (queued);
    } finally {
      busy = false;
      refreshTimers();
    }
  }

  function readView(raw: unknown): View {
    const body =
      raw && typeof raw === "object"
        ? (raw as { ids?: unknown; typing?: unknown; email?: unknown; name?: unknown; stream?: unknown; streams?: unknown })
        : {};
    const ids: string[] = [];
    if (Array.isArray(body.ids)) {
      for (const item of body.ids) {
        if (typeof item !== "string" || ids.length >= 3) continue;
        const id = item.trim().replace(/^<|>$/g, "").trim();
        if (!isSharedTypingId(id) || ids.includes(id)) continue;
        ids.push(id);
      }
    }
    const email = typeof body.email === "string" ? body.email.trim().slice(0, 254) : "";
    const name = typeof body.name === "string" ? body.name.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) : "";
    return {
      ids,
      typing: body.typing === true && ids.length > 0 && email.includes("@"),
      email,
      name,
      streams: readStreamViews(body.streams ?? body.stream, email),
    };
  }

  /**
   * Stream views are only ever stream-shaped rooms (never a Message-ID, so
   * text cannot reach a group dots room), addressed to valid people other
   * than the sender. Draft text is kept only on single-addressee views (a
   * pair room); a multi-addressee view is a group ready announcement and
   * its text is stripped here even if the renderer sent some. Capped at
   * one discovery room plus STREAM_PEER_CAP pair rooms, within the relay's
   * 8-room budget alongside Message-ID rooms.
   */
  function readStreamViews(raw: unknown, email: string): StreamView[] {
    if (!email.includes("@")) return [];
    const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
    const out: StreamView[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      if (out.length >= 5) break;
      if (!item || typeof item !== "object") continue;
      const body = item as { id?: unknown; to?: unknown; text?: unknown; html?: unknown; ready?: unknown; sent?: unknown };
      if (typeof body.id !== "string" || !isStreamRoomId(body.id) || seen.has(body.id)) continue;
      const rawTo = Array.isArray(body.to) ? body.to : typeof body.to === "string" ? [body.to] : [];
      const to = [
        ...new Set(
          rawTo
            .filter((entry): entry is string => typeof entry === "string")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(entry)),
        ),
      ].slice(0, 100);
      if (to.length === 0) continue;
      if (to.some((entry) => entry.toLowerCase() === email.toLowerCase())) continue;
      if (body.ready !== true) continue;
      const rawHtml =
        typeof body.html === "string"
          ? sanitizeStreamHtml(body.html)
          : typeof body.text === "string"
            ? streamHtmlFromText(body.text)
            : "";
      seen.add(body.id);
      out.push({
        id: body.id,
        to,
        html: to.length === 1 ? rawHtml : "",
        ready: true,
        sent: body.sent === true && to.length === 1 && rawHtml.length > 0,
      });
    }
    return out;
  }

  function sameView(a: View, b: View): boolean {
    const streamKey = (view: View) =>
      view.streams.map((stream) => `${stream.id}\n${stream.to.join(",")}\n${stream.html}\n${stream.sent}`).join("\n");
    return (
      a.typing === b.typing &&
      a.email === b.email &&
      a.name === b.name &&
      a.ids.join("\n") === b.ids.join("\n") &&
      streamKey(a) === streamKey(b)
    );
  }

  function setView(senderId: number, raw: unknown): void {
    const next = readView(raw);
    if (next.ids.length === 0) {
      if (!views.delete(senderId)) return;
    } else {
      const prev = views.get(senderId);
      if (prev && sameView(prev, next)) return;
      views.set(senderId, next);
    }
    requestJoin(false);
    publish(false);
    refreshTimers();
  }

  function forget(senderId: number): void {
    if (!views.delete(senderId)) return;
    requestJoin(false);
    publish(false);
    refreshTimers();
  }

  function bind(next: RealtimeChannel | null): void {
    channel = next;
    joined.clear();
    if (!next) {
      announced.clear();
      streamAnnounced.clear();
      typers.clear();
      streamers.clear();
      emit();
      refreshTimers();
      return;
    }
    requestJoin(false);
    refreshTimers();
  }

  function sweep(): void {
    const now = deps.clock.now();
    let changed = false;
    for (const [key, hit] of typers) {
      if (now - hit.at > TYPING_STALE_MS) {
        typers.delete(key);
        changed = true;
      }
    }
    for (const [key, hit] of streamers) {
      if (now - hit.at > TYPING_STALE_MS) {
        streamers.delete(key);
        changed = true;
      }
    }
    if (changed) emit();
    if (retryAt && now >= retryAt) {
      retryAt = 0;
      requestJoin(false);
    } else if (expiresAt > 0 && jwt && expiresAt * 1000 - now < TOKEN_LEAD_MS && desiredIds().length > 0) {
      void syncJoin(true);
    }
    refreshTimers();
  }

  function pulse(): void {
    publish(true);
  }

  /**
   * The 2s pulse and 1s sweep only run while they have work: a draft with
   * text (or an announced flag to retract) for the pulse, and an open thread
   * view, a live typer, or a pending retry for the sweep. Idle at the inbox,
   * typing presence costs zero wakeups instead of three a second forever.
   */
  function refreshTimers(): void {
    const wantPulse =
      timersArmed &&
      (typingIds().size > 0 || announced.size > 0 || [...views.values()].some((view) => view.streams.length > 0));
    const wantSweep = timersArmed && (views.size > 0 || typers.size > 0 || retryAt > 0);
    if (wantPulse && !pulseTimer) pulseTimer = setInterval(() => pulse(), TYPING_PULSE_MS);
    if (!wantPulse && pulseTimer) { clearInterval(pulseTimer); pulseTimer = null; }
    if (wantSweep && !sweepTimer) sweepTimer = setInterval(() => sweep(), 1_000);
    if (!wantSweep && sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
  }

  function start(): void {
    timersArmed = true;
    refreshTimers();
  }

  function stop(): void {
    timersArmed = false;
    if (pulseTimer) clearInterval(pulseTimer);
    if (sweepTimer) clearInterval(sweepTimer);
    pulseTimer = null;
    sweepTimer = null;
    const who = speaker();
    for (const id of [...announced]) sendFlag(id, false, who.email, who.name);
    announced.clear();
    views.clear();
    publishStreams(true);
    streamAnnounced.clear();
    leaveSocketRooms();
  }

  return {
    start,
    stop,
    bind,
    setView,
    forget,
    snapshot: () => snapshot,
    sweep,
    pulse,
  };
}

function parseRooms(body: unknown, ids: string[]): { rooms: Room[]; jwt: string; expiresAt: number } {
  if (!body || typeof body !== "object") throw new Error("typing register answered with something unexpected");
  const record = body as { rooms?: unknown; jwt?: unknown; expiresAt?: unknown };
  if (!Array.isArray(record.rooms) || typeof record.jwt !== "string" || typeof record.expiresAt !== "number") {
    throw new Error("typing register answered with something unexpected");
  }
  const byId = new Map<string, Room>();
  for (const item of record.rooms) {
    if (!item || typeof item !== "object") throw new Error("typing register answered with something unexpected");
    const room = item as { id?: unknown; channel?: unknown; topic?: unknown };
    if (typeof room.id !== "string" || typeof room.channel !== "string" || typeof room.topic !== "string") {
      throw new Error("typing register answered with something unexpected");
    }
    if (!CHANNEL.test(room.channel) || room.topic !== `type:${room.channel}`) {
      throw new Error("typing register answered with something unexpected");
    }
    byId.set(room.id, { id: room.id, channel: room.channel, topic: room.topic });
  }
  if (byId.size !== ids.length || ids.some((id) => !byId.has(id))) {
    throw new Error("typing register answered with something unexpected");
  }
  return { rooms: ids.map((id) => byId.get(id)!), jwt: record.jwt, expiresAt: record.expiresAt };
}
