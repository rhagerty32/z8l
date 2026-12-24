import assert from "node:assert/strict";
import test from "node:test";
import { parseRelayConfig } from "./relayConfig.js";
import { RealtimeChannel, type SocketLike } from "./relayRealtime.js";
import { FakeClock, jsonResponse, tick } from "./testSupport.js";
import { createTypingPresence, TYPING_JOIN_DEBOUNCE_MS, TYPING_STALE_MS, type TypingSnapshot } from "./typingPresence.js";

const CONFIG = parseRelayConfig("https://abc.supabase.co", "anon-public-key")!;
const START = 1_800_000_000_000;
const ROOM = "b".repeat(32);
const MESSAGE = "CABc123@mail.example";

class FakeSocket implements SocketLike {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Array<{ topic: string; event: string; payload: any; ref?: string }> = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(JSON.parse(data));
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
}

function replyJoin(socket: FakeSocket, topic: string): void {
  const join = [...socket.sent].reverse().find((message) => message.event === "phx_join" && message.topic === topic);
  assert.ok(join, `join for ${topic}`);
  socket.serverSends({ topic, event: "phx_reply", payload: { status: "ok", response: {} }, ref: join.ref });
}

test("typing uses the mailbox socket: join on open, broadcast while drafting, ignore yourself, go stale", async () => {
  const clock = new FakeClock(START);
  const snaps: TypingSnapshot[] = [];
  const bodies: unknown[] = [];
  const forces: boolean[] = [];
  let registers = 0;
  const logs: string[] = [];
  const changes: string[] = [];
  let socket!: FakeSocket;
  const channel = new RealtimeChannel({
    url: CONFIG.realtimeUrl,
    anonKey: CONFIG.anonKey,
    topic: `gmail:${"a".repeat(32)}`,
    jwt: "mail-jwt",
    clock,
    createSocket: (url) => {
      socket = new FakeSocket(url);
      return socket;
    },
    onJoined: () => {},
    onChanged: (id) => changes.push(id),
    onClosed: () => {},
  });
  const typing = createTypingPresence({
    config: () => CONFIG,
    accessToken: async (force) => {
      forces.push(Boolean(force));
      return force ? "fresh" : "old";
    },
    fetch: async (_url, init) => {
      registers += 1;
      const auth = (init?.headers as Record<string, string>).authorization;
      if (registers === 1) return jsonResponse({ error: "no" }, { status: 401 });
      assert.equal(auth, "Bearer fresh");
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({
        rooms: [{ id: MESSAGE, channel: ROOM, topic: `type:${ROOM}` }],
        jwt: "typing-jwt",
        expiresAt: Math.floor(clock.now() / 1000) + 3600,
      });
    },
    clock,
    onChange: (snapshot) => snaps.push(snapshot),
    log: (message) => logs.push(message),
  });

  channel.connect();
  socket.open();
  replyJoin(socket, `realtime:gmail:${"a".repeat(32)}`);
  typing.bind(channel);
  typing.setView(1, { ids: [`<${MESSAGE}>`, "g:local-thread"], typing: false, email: "me@ex.co", name: "Me" });
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  const typingTopic = `realtime:type:${ROOM}`;
  for (let i = 0; i < 20 && !socket.sent.some((message) => message.topic === typingTopic); i += 1) await tick();
  assert.equal(registers, 2, "a 401 refreshes the Google token once");
  assert.deepEqual(bodies[0], { ids: [MESSAGE] }, "gmail thread ids are not rooms");
  const join = socket.sent.find((message) => message.event === "phx_join" && message.topic === typingTopic);
  assert.equal(join?.payload.access_token, "typing-jwt");
  assert.equal(join?.payload.config.private, true);
  replyJoin(socket, typingTopic);
  assert.equal(socket.sent.some((message) => message.event === "broadcast"), false, "an open thread with an empty draft only listens");

  typing.setView(1, { ids: [MESSAGE], typing: true, email: "me@ex.co", name: "Me" });
  const sent = [...socket.sent].reverse().find((message) => message.event === "broadcast");
  assert.equal(sent?.topic, typingTopic);
  assert.deepEqual(sent?.payload, { type: "broadcast", event: "typing", payload: { email: "me@ex.co", name: "Me", on: true } });

  socket.serverSends({
    topic: typingTopic,
    event: "broadcast",
    payload: { type: "broadcast", event: "typing", payload: { email: "sam@ex.co", name: "Sam", on: true } },
  });
  socket.serverSends({
    topic: typingTopic,
    event: "broadcast",
    payload: { type: "broadcast", event: "typing", payload: { email: "me@ex.co", name: "Me", on: true } },
  });
  socket.serverSends({
    topic: typingTopic,
    event: "broadcast",
    payload: { type: "broadcast", event: "typing", payload: { email: "nope", name: "X", on: true } },
  });
  assert.deepEqual(typing.snapshot().typers, [{ email: "sam@ex.co", name: "Sam", ids: [MESSAGE] }]);

  typing.setView(1, { ids: [MESSAGE], typing: false, email: "me@ex.co", name: "Me" });
  const off = [...socket.sent].reverse().find((message) => message.event === "broadcast" && message.payload.payload.on === false);
  assert.equal(off?.payload.payload.email, "me@ex.co");

  await clock.advance(TYPING_STALE_MS + 1);
  typing.sweep();
  assert.deepEqual(typing.snapshot().typers, []);
  assert.equal(snaps.at(-1)?.typers.length, 0);

  socket.serverSends({ topic: typingTopic, event: "phx_error", payload: {}, ref: null });
  assert.equal(socket.closed, false, "a typing room error leaves the mailbox socket up");
  assert.ok(logs.some((line) => line.startsWith("typing room closed")));
  socket.serverSends({
    topic: `realtime:gmail:${"a".repeat(32)}`,
    event: "broadcast",
    payload: { type: "broadcast", event: "changed", payload: { historyId: "42" } },
  });
  assert.deepEqual(changes, ["42"]);
  assert.deepEqual(forces, [false, true]);
});

test("typing-join waits for Message-IDs to settle and reuses a live token", async () => {
  const clock = new FakeClock(START);
  let registers = 0;
  let socket!: FakeSocket;
  const channel = new RealtimeChannel({
    url: CONFIG.realtimeUrl,
    anonKey: CONFIG.anonKey,
    topic: `gmail:${"a".repeat(32)}`,
    jwt: "mail-jwt",
    clock,
    createSocket: (url) => {
      socket = new FakeSocket(url);
      return socket;
    },
    onJoined: () => {},
    onChanged: () => {},
    onClosed: () => {},
  });
  const typing = createTypingPresence({
    config: () => CONFIG,
    accessToken: async () => "token",
    fetch: async (_url, init) => {
      registers += 1;
      const ids = (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
      return jsonResponse({
        rooms: ids.map((id) => ({ id, channel: ROOM, topic: `type:${ROOM}` })),
        jwt: "typing-jwt",
        expiresAt: Math.floor(clock.now() / 1000) + 3600,
      });
    },
    clock,
    onChange: () => {},
  });
  channel.connect();
  socket.open();
  replyJoin(socket, `realtime:gmail:${"a".repeat(32)}`);
  typing.bind(channel);
  typing.setView(1, { ids: [MESSAGE], typing: false, email: "me@ex.co", name: "Me" });
  typing.setView(1, { ids: [MESSAGE, "CABc999@mail.example"], typing: false, email: "me@ex.co", name: "Me" });
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS - 1);
  assert.equal(registers, 0, "a loading thread does not join on the first id list");
  await clock.advance(1);
  for (let i = 0; i < 20 && registers === 0; i += 1) await tick();
  assert.equal(registers, 1);
  typing.setView(1, { ids: [MESSAGE], typing: true, email: "me@ex.co", name: "Me" });
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  for (let i = 0; i < 10; i += 1) await tick();
  assert.equal(registers, 1, "a subset of the live grant reuses the typing token");
  typing.setView(1, { ids: [MESSAGE], typing: true, email: "me@ex.co", name: "Me" });
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  assert.equal(registers, 1, "the same view does not request typing-join again");
});
