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

export type TypingSnapshot = {
  typers: TypingPeer[];
};

type View = {
  ids: string[];
  typing: boolean;
  email: string;
  name: string;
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

export function typingBroadcast(payload: unknown): { email: string; name: string; on: boolean } | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { email?: unknown; name?: unknown; on?: unknown };
  if (typeof body.email !== "string") return null;
  const email = body.email.trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  if (typeof body.name !== "string" || body.name.length > 80) return null;
  if (typeof body.on !== "boolean") return null;
  const name = body.name.replace(/[\u0000-\u001f]/g, "").trim();
  return { email, name, on: body.on };
}

/**
 * Typing bubbles over the Gmail relay's Realtime socket. Opening a thread joins one private room per
 * shared Message-ID (`type:<hmac>`). The room name is minted by `typing-join`, so two people on any
 * network who both have that message meet there. The app broadcasts `{email, name, on}` while a draft
 * has text. Mail pings stay on the mailbox channel; a rejected typing room does not drop them.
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
  let lastSpeaker = { email: "", name: "" };
  let retryAt = 0;
  let generation = 0;
  let busy = false;
  let queued = false;
  let queuedForce = false;
  let snapshot: TypingSnapshot = { typers: [] };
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

  /** Rooms to join: the thread being typed in first, then any open thread, capped at 8. */
  function desiredIds(): string[] {
    const out: string[] = [];
    for (const view of views.values()) {
      if (!view.typing) continue;
      for (const id of view.ids) pushId(out, id);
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
  }

  function leaveSocketRooms(): void {
    if (channel) {
      for (const room of rooms) channel.leaveRoom(room.topic);
    }
    joined.clear();
  }

  function note(messageId: string, payload: unknown): void {
    const body = typingBroadcast(payload);
    if (!body || isSelf(body.email)) return;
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
    leaveSocketRooms();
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
    const body = raw && typeof raw === "object" ? (raw as { ids?: unknown; typing?: unknown; email?: unknown; name?: unknown }) : {};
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
    return { ids, typing: body.typing === true && ids.length > 0 && email.includes("@"), email, name };
  }

  function sameView(a: View, b: View): boolean {
    return a.typing === b.typing && a.email === b.email && a.name === b.name && a.ids.join("\n") === b.ids.join("\n");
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
      typers.clear();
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
    const wantPulse = timersArmed && (typingIds().size > 0 || announced.size > 0);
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
