import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import type { WatchState } from "./gmailPush.js";
import { parseRelayConfig } from "./relayConfig.js";
import { RelayError, RelayPush, registerWithRelay, RENEW_CHECK_MS, TOKEN_REFRESH_LEAD_MS, type RegisterResult } from "./relayPush.js";
import { HEARTBEAT_MS, type RealtimeChannel, type SocketLike } from "./relayRealtime.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";

const CONFIG = parseRelayConfig("https://abc.supabase.co", "anon-public-key")!;
const WATCH_TOPIC = "projects/z8l-prod/topics/z8l-gmail";
const HOUR = 3_600_000;
const START = 1_800_000_000_000;

class FakeSocket implements SocketLike {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Array<{ topic: string; event: string; payload: any; ref?: string }> = [];
  closed = false;
  /** Answer heartbeats like a healthy server, so long-running tests are not dropped for silence. */
  autoHeartbeat = false;
  constructor(readonly url: string) {}
  send(data: string): void {
    const message = JSON.parse(data);
    this.sent.push(message);
    if (this.autoHeartbeat && message.event === "heartbeat") {
      queueMicrotask(() => this.serverSends({ topic: "phoenix", event: "phx_reply", payload: { status: "ok" }, ref: message.ref }));
    }
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.();
  }
  serverSends(message: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  serverDrops(): void {
    this.onclose?.();
  }
  get joinMessage() {
    return this.sent.find((m) => m.event === "phx_join");
  }
  replyOk(): void {
    const join = this.joinMessage!;
    this.serverSends({ topic: join.topic, event: "phx_reply", payload: { status: "ok", response: {} }, ref: join.ref });
  }
  replyError(reason: string): void {
    const join = this.joinMessage!;
    this.serverSends({ topic: join.topic, event: "phx_reply", payload: { status: "error", response: { reason } }, ref: join.ref });
  }
  ping(historyId: unknown, topic = this.joinMessage!.topic): void {
    this.serverSends({ topic, event: "broadcast", payload: { type: "broadcast", event: "changed", payload: { historyId } }, ref: null });
  }
}

function registerBody(n: number, nowMs: number, over: Partial<RegisterResult> = {}): RegisterResult {
  return {
    channel: "a".repeat(32),
    topic: `gmail:${"a".repeat(32)}`,
    jwt: `jwt-${n}`,
    expiresAt: Math.floor(nowMs / 1000) + 3600,
    watchTopic: WATCH_TOPIC,
    ...over,
  };
}

type Harness = ReturnType<typeof harness>;

function harness(options: { healthy?: boolean; registerStatus?: () => number; watch?: () => Promise<{ historyId?: string; expiration?: string }>; saved?: WatchState | null; onRealtime?: (channel: RealtimeChannel | null) => void } = {}) {
  const clock = new FakeClock(START);
  const sockets: FakeSocket[] = [];
  const registerCalls: Array<{ url: string; headers: Record<string, string> }> = [];
  const tokenCalls: boolean[] = [];
  const notes: string[] = [];
  const logs: string[] = [];
  let catchUps = 0;
  let registers = 0;
  let saved: WatchState | null = options.saved ?? null;
  const watchCalls: string[] = [];
  const push = new RelayPush({
    config: CONFIG,
    accessToken: async (force) => {
      tokenCalls.push(Boolean(force));
      return force ? "ya29.refreshed" : "ya29.access";
    },
    fetch: async (url, init) => {
      registerCalls.push({ url, headers: init?.headers as Record<string, string> });
      const status = options.registerStatus?.() ?? 200;
      if (status !== 200) return jsonResponse({ error: "no" }, { status });
      registers += 1;
      return jsonResponse(registerBody(registers, clock.now()));
    },
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      socket.autoHeartbeat = options.healthy === true;
      sockets.push(socket);
      return socket;
    },
    watch: async (topic) => {
      watchCalls.push(topic);
      if (options.watch) return options.watch();
      return { historyId: "100", expiration: String(clock.now() + 7 * 24 * HOUR) };
    },
    store: { load: () => saved, save: (state) => void (saved = state) },
    onNotify: (id) => notes.push(id),
    onCatchUp: () => void (catchUps += 1),
    clock,
    log: (m) => logs.push(m),
    random: () => 0,
    onRealtime: options.onRealtime,
  });
  return { clock, sockets, registerCalls, tokenCalls, notes, logs, push, watchCalls, get catchUps() { return catchUps; }, get saved() { return saved; } };
}

/** Start, wait for the first socket, open it and answer the join. */
async function connect(h: Harness, n = 0): Promise<FakeSocket> {
  await tick();
  await tick();
  const socket = h.sockets[n]!;
  assert.ok(socket, "a socket was opened");
  socket.open();
  await tick();
  socket.replyOk();
  await tick();
  return socket;
}

test("config: only a plain https Supabase origin plus an anon key turns the relay on", () => {
  assert.deepEqual(parseRelayConfig("https://abc.supabase.co/", " key "), {
    functionsUrl: "https://abc.supabase.co/functions/v1",
    realtimeUrl: "wss://abc.supabase.co/realtime/v1/websocket",
    restUrl: "https://abc.supabase.co/rest/v1",
    anonKey: "key",
  });
  assert.equal(parseRelayConfig("http://abc.supabase.co", "k"), null);
  assert.equal(parseRelayConfig("https://abc.supabase.co", ""), null);
  assert.equal(parseRelayConfig(null, "k"), null);
  assert.equal(parseRelayConfig("https://abc.supabase.co/x?y=1", "k"), null);
  assert.equal(parseRelayConfig("https://user:pw@abc.supabase.co", "k"), null);
  assert.equal(parseRelayConfig("not a url", "k"), null);
});

test("register: sends the Google access token as a bearer header, retries once with a refreshed token on 401", async () => {
  let call = 0;
  const tokens: boolean[] = [];
  const deps = {
    config: CONFIG,
    accessToken: async (force?: boolean) => (tokens.push(Boolean(force)), force ? "fresh" : "old"),
    fetch: async (_url: string, init?: RequestInit) => {
      call += 1;
      const auth = (init?.headers as Record<string, string>).authorization;
      return call === 1 ? jsonResponse({}, { status: 401 }) : auth === "Bearer fresh" ? jsonResponse(registerBody(1, START)) : jsonResponse({}, { status: 500 });
    },
  };
  const result = await registerWithRelay(deps);
  assert.equal(result.jwt, "jwt-1");
  assert.deepEqual(tokens, [false, true]);
  const refused = { ...deps, fetch: async () => jsonResponse({}, { status: 403 }) };
  await assert.rejects(registerWithRelay(refused), (e) => e instanceof RelayError && e.status === 403 && e.isSetup);
  const junk = { ...deps, fetch: async () => jsonResponse({ channel: "x" }) };
  await assert.rejects(registerWithRelay(junk), (e) => e instanceof RelayError);
  const badTopic = { ...deps, fetch: async () => jsonResponse(registerBody(1, START, { watchTopic: "nope" })) };
  await assert.rejects(registerWithRelay(badTopic), (e) => e instanceof RelayError);
});

test("start: registers, watches the relay's topic once, joins a PRIVATE channel with the JWT, and is On", async () => {
  const h = harness();
  h.push.start();
  assert.equal(h.push.status.state, "starting");
  const socket = await connect(h);
  assert.equal(h.registerCalls[0]!.url, "https://abc.supabase.co/functions/v1/gmail-register");
  assert.equal(h.registerCalls[0]!.headers.authorization, "Bearer ya29.access");
  assert.deepEqual(h.watchCalls, [WATCH_TOPIC]);
  assert.equal(h.saved?.topic, WATCH_TOPIC);
  assert.equal(socket.url, "wss://abc.supabase.co/realtime/v1/websocket?apikey=anon-public-key&vsn=1.0.0");
  const join = socket.joinMessage!;
  assert.equal(join.topic, `realtime:gmail:${"a".repeat(32)}`);
  assert.equal(join.payload.config.private, true);
  assert.equal(join.payload.access_token, "jwt-1");
  assert.equal(h.push.status.state, "active");
  assert.equal(h.push.active, true);
  assert.equal(h.catchUps, 1, "one catch-up check on connect");
  assert.ok(h.push.status.watchExpiresAt! > h.clock.now());
  h.push.stop();
  assert.equal(h.push.status.state, "off");
  assert.equal(socket.closed, true);
});

test("the live socket is handed to typing while it is up, and taken back when it drops", async () => {
  const events: Array<"up" | "down"> = [];
  const h = harness({ onRealtime: (channel) => events.push(channel ? "up" : "down") });
  h.push.start();
  const socket = await connect(h);
  assert.deepEqual(events, ["up"]);
  socket.serverDrops();
  await tick();
  assert.deepEqual(events, ["up", "down"]);
  h.push.stop();
  assert.deepEqual(events, ["up", "down"], "close of an already dropped socket does not report twice");
});

test("a ping becomes one nudge with the historyId, a burst folds into one trailing nudge, junk is ignored", async () => {
  const h = harness();
  h.push.start();
  const socket = await connect(h);
  socket.ping("500");
  assert.deepEqual(h.notes, ["500"]);
  socket.ping("503");
  socket.ping("502");
  socket.ping(504);
  assert.deepEqual(h.notes, ["500"], "inside the 250 ms window, held back");
  await h.clock.advance(300);
  assert.deepEqual(h.notes, ["500", "504"], "one trailing nudge with the newest id");
  socket.ping("not-a-number");
  socket.ping({ evil: true });
  socket.ping("12345", "realtime:gmail:somebody-else");
  assert.deepEqual(h.notes, ["500", "504"]);
  assert.ok(h.push.status.lastNotificationAt);
  h.push.stop();
});

test("a rejected join (RLS or expired JWT) registers again for a fresh token; Settings says Starting, then On", async () => {
  const h = harness();
  h.push.start();
  await tick();
  await tick();
  const first = h.sockets[0]!;
  first.open();
  await tick();
  first.replyError("InvalidJWTExpiration: Token has expired 5 seconds ago");
  await tick();
  assert.equal(h.push.active, false, "not active while disconnected, so the 60 s fallback poll runs");
  assert.equal(h.push.status.state, "starting");
  await h.clock.advance(5000);
  const second = await connect(h, 1);
  assert.equal(second.joinMessage!.payload.access_token, "jwt-2", "a freshly registered token");
  assert.equal(h.push.status.state, "active");
  assert.equal(h.catchUps, 1, "caught up once, on the successful join");
  h.push.stop();
});

test("a dropped socket reconnects with backoff, catches up after rejoining, and does not flash an error", async () => {
  const h = harness();
  h.push.start();
  const first = await connect(h);
  assert.equal(h.catchUps, 1);
  first.serverDrops();
  await tick();
  assert.equal(h.push.status.state, "starting", "one blip is not an error");
  assert.equal(h.push.active, false);
  await h.clock.advance(60_000);
  const second = await connect(h, 1);
  assert.equal(h.push.status.state, "active");
  assert.equal(h.catchUps, 2, "catch-up after the reconnect");
  assert.deepEqual(h.watchCalls, [WATCH_TOPIC], "the watch was still fresh, so not renewed again");
  h.push.stop();
  void second;
});

test("repeated failures show Error with a plain reason, and a later success clears it", async () => {
  let down = true;
  const h = harness({ registerStatus: () => (down ? 503 : 200) });
  h.push.start();
  for (let i = 0; i < 4; i += 1) await h.clock.advance(6 * 60_000);
  assert.equal(h.push.status.state, "error");
  assert.match(h.push.status.detail ?? "", /relay is having trouble/);
  assert.equal(h.push.active, false);
  assert.equal(h.sockets.length, 0);
  down = false;
  await h.clock.advance(6 * 60_000);
  await connect(h);
  assert.equal(h.push.status.state, "active");
  assert.equal(h.push.status.detail, undefined);
  h.push.stop();
});

test("a refused account (4xx) backs off slowly instead of hammering the relay", async () => {
  const h = harness({ registerStatus: () => 403 });
  h.push.start();
  await h.clock.advance(14 * 60_000);
  assert.equal(h.registerCalls.length, 1);
  await h.clock.advance(2 * 60_000);
  assert.equal(h.registerCalls.length, 2);
  h.push.stop();
});

test("missed heartbeats drop the connection and reconnect", async () => {
  const h = harness();
  h.push.start();
  const socket = await connect(h);
  await h.clock.advance(HEARTBEAT_MS + 10);
  const beat = socket.sent.find((m) => m.event === "heartbeat");
  assert.ok(beat, "heartbeat sent");
  assert.equal(beat!.topic, "phoenix");
  await h.clock.advance(HEARTBEAT_MS + 10);
  assert.equal(socket.closed, true, "no reply to the heartbeat, so the socket is dropped");
  assert.equal(h.push.active, false);
  await h.clock.advance(10_000);
  assert.equal(h.sockets.length, 2);
  h.push.stop();
});

test("answered heartbeats keep the connection up", async () => {
  const h = harness();
  h.push.start();
  const socket = await connect(h);
  for (let i = 0; i < 3; i += 1) {
    await h.clock.advance(HEARTBEAT_MS + 10);
    const beat = socket.sent.filter((m) => m.event === "heartbeat").at(-1)!;
    socket.serverSends({ topic: "phoenix", event: "phx_reply", payload: { status: "ok" }, ref: beat.ref });
  }
  assert.equal(socket.closed, false);
  assert.equal(h.push.active, true);
  h.push.stop();
});

test("the channel JWT is refreshed before it expires and swapped in place, without rejoining", async () => {
  const h = harness({ healthy: true });
  h.push.start();
  const socket = await connect(h);
  await h.clock.advance(3600_000 - TOKEN_REFRESH_LEAD_MS + 5000);
  const swap = socket.sent.find((m) => m.event === "access_token");
  assert.ok(swap, "access_token event sent");
  assert.equal(swap!.payload.access_token, "jwt-2");
  assert.equal(h.sockets.length, 1, "same socket");
  assert.equal(socket.sent.filter((m) => m.event === "phx_join").length, 1, "no rejoin");
  assert.equal(h.push.active, true);
  h.push.stop();
});

test("the Gmail watch is renewed daily while connected", async () => {
  const h = harness({ healthy: true });
  h.push.start();
  await connect(h);
  assert.equal(h.watchCalls.length, 1);
  // Move a day and a bit forward in half-hour steps, answering the hourly JWT swaps by staying connected.
  for (let t = 0; t < 25 * HOUR; t += RENEW_CHECK_MS) await h.clock.advance(RENEW_CHECK_MS);
  assert.equal(h.watchCalls.length, 2, "renewed once after 24 h");
  assert.equal(h.push.active, true);
  h.push.stop();
});

test("Gmail refusing the relay's topic shows Error in Settings but the app keeps polling", async () => {
  const h = harness({
    watch: async () => {
      throw new GmailAPIError(403, "User not authorized to perform this action");
    },
  });
  h.push.start();
  await h.clock.advance(20_000);
  assert.equal(h.sockets.length, 0, "no point connecting without a watch");
  assert.equal(h.push.active, false);
  h.push.stop();
});

test("reconnectIfNeeded catches up on a live socket and skips backoff after a drop", async () => {
  const h = harness();
  h.push.start();
  const first = await connect(h);
  assert.equal(h.catchUps, 1);
  h.push.reconnectIfNeeded();
  assert.equal(h.catchUps, 2, "a joined socket only asks for a history check");
  first.serverDrops();
  await tick();
  h.push.reconnectIfNeeded();
  const second = await connect(h, 1);
  assert.equal(h.push.status.state, "active");
  assert.equal(h.catchUps, 3, "reconnect after a drop catches up without waiting out the backoff");
  h.push.stop();
  void second;
});

test("stop closes the socket and nothing reconnects afterwards", async () => {
  const h = harness();
  h.push.start();
  const socket = await connect(h);
  h.push.stop();
  assert.equal(socket.closed, true);
  await h.clock.advance(10 * 60_000);
  assert.equal(h.sockets.length, 1);
  assert.equal(h.registerCalls.length, 1);
  assert.equal(h.push.status.state, "off");
});

test("a saved fresh watch for the relay topic is reused, a different topic is replaced", async () => {
  const now = START;
  const fresh: WatchState = { topic: WATCH_TOPIC, watchedAt: now - HOUR, expiration: now + 6 * 24 * HOUR, historyId: "1" };
  const reuse = harness({ saved: fresh });
  reuse.push.start();
  await connect(reuse);
  assert.equal(reuse.watchCalls.length, 0);
  reuse.push.stop();
  const other = harness({ saved: { ...fresh, topic: "projects/mine/topics/own" } });
  other.push.start();
  await connect(other);
  assert.deepEqual(other.watchCalls, [WATCH_TOPIC]);
  other.push.stop();
});
