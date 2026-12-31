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
  sent: Array<{ topic: string; event: string; payload: any; ref?: string; join_ref?: string }> = [];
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


test("live typing: two instances stream only on the pair room, cap, clear, and reject group-room text", async () => {
  const clock = new FakeClock(START);
  const STREAM = `z8l-stream-v1.${"a".repeat(64)}`;
  // Deterministic stand-in for typing-join's HMAC: same id, same room, both sides.
  const channelFor = (id: string) => {
    let hash = 0;
    for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return hash.toString(16).padStart(8, "0").repeat(4);
  };
  type Client = {
    socket: FakeSocket;
    typing: ReturnType<typeof createTypingPresence>;
    cursor: number;
    replied: Set<string>;
  };
  const clients: Client[] = [];
  function makeClient(mailbox: string): Client {
    let socket!: FakeSocket;
    const channel = new RealtimeChannel({
      url: CONFIG.realtimeUrl,
      anonKey: CONFIG.anonKey,
      topic: `gmail:${mailbox.repeat(32)}`,
      jwt: "mailbox-jwt",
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
        const ids = (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
        return jsonResponse({
          rooms: ids.map((id) => ({ id, channel: channelFor(id), topic: `type:${channelFor(id)}` })),
          jwt: "typing-jwt",
          expiresAt: Math.floor(clock.now() / 1000) + 3600,
        });
      },
      clock,
      onChange: () => {},
    });
    channel.connect();
    socket.open();
    replyJoin(socket, `realtime:gmail:${mailbox.repeat(32)}`);
    typing.bind(channel);
    const client: Client = { socket, typing, cursor: 0, replied: new Set() };
    clients.push(client);
    return client;
  }
  /** Answer every pending room join, then route broadcasts to the other client. */
  async function settle() {
    for (let round = 0; round < 30; round += 1) {
      await tick();
      let moved = false;
      for (const client of clients) {
        for (const message of client.socket.sent) {
          if (message.event !== "phx_join" || !message.ref || client.replied.has(message.ref)) continue;
          client.replied.add(message.ref);
          replyJoin(client.socket, message.topic);
          moved = true;
        }
      }
      for (const [index, client] of clients.entries()) {
        const other = clients[1 - index]!;
        while (client.cursor < client.socket.sent.length) {
          const message = client.socket.sent[client.cursor++]!;
          if (message.event !== "broadcast") continue;
          other.socket.serverSends({ topic: message.topic, event: "broadcast", payload: message.payload });
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  const ryan = makeClient("a");
  const dean = makeClient("b");
  const view = (email: string, name: string, to: string, html: string, typing = html.length > 0) => ({
    ids: [MESSAGE],
    typing,
    email,
    name,
    stream: { id: STREAM, to, html, ready: true },
  });

  // Both opted in, thread open, nothing typed: ready announcements cross.
  ryan.typing.setView(1, view("ryan@spotparking.com", "Ryan", "dean@spotparking.com", ""));
  dean.typing.setView(1, view("dean@spotparking.com", "Dean", "ryan@spotparking.com", ""));
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  await settle();
  assert.deepEqual(
    dean.typing.snapshot().streams.map((s) => [s.email, s.to, s.ready, s.html]),
    [["ryan@spotparking.com", ["dean@spotparking.com"], true, ""]],
  );
  assert.equal(ryan.typing.snapshot().streams[0]?.email, "dean@spotparking.com");

  // Ryan types: Dean sees the text on the stream room and dots on the Message-ID room.
  ryan.typing.setView(1, view("ryan@spotparking.com", "Ryan", "dean@spotparking.com", "<div><strong>hello</strong> Dean<br>next line</div><script>alert(1)</script>"));
  await settle();
  assert.equal(dean.typing.snapshot().streams[0]?.html, "<div><strong>hello</strong> Dean<br>next line</div>");
  assert.deepEqual(dean.typing.snapshot().typers.map((t) => t.email), ["ryan@spotparking.com"]);
  const messageRoom = `realtime:type:${channelFor(MESSAGE)}`;
  for (const message of ryan.socket.sent.filter((m) => m.event === "broadcast" && m.topic === messageRoom)) {
    assert.equal(message.payload.payload.html, undefined, "draft text never rides a Message-ID room");
  }

  // Over the cap: sanitized HTML stays bounded.
  ryan.typing.setView(
    1,
    view("ryan@spotparking.com", "Ryan", "dean@spotparking.com", `<div>${"x".repeat(7000)}tail</div>`),
  );
  await settle();
  assert.ok((dean.typing.snapshot().streams[0]?.html.length ?? 0) <= 6010);
  assert.ok(dean.typing.snapshot().streams[0]?.html.includes("…"));

  // Clear (send/blur/switch all land here): stream and dots retract at once.
  ryan.typing.setView(1, { ids: [MESSAGE], typing: false, email: "ryan@spotparking.com", name: "Ryan", stream: null });
  await settle();
  assert.deepEqual(dean.typing.snapshot().streams, []);
  assert.deepEqual(dean.typing.snapshot().typers, []);

  // Send cycle regression: sending adds a Message-ID room. The unchanged
  // stream room must not leave/rejoin (that churn let a stale phx_close
  // kill the fresh join, stranding both sides on waiting dots), a stale
  // close frame for a previous join must be ignored, and typing again
  // after the send must still stream.
  const SENT_MESSAGE = "CABc456@mail.example";
  const viewAfterSend = (email: string, name: string, to: string, html: string) => ({
    ids: [MESSAGE, SENT_MESSAGE],
    typing: html.length > 0,
    email,
    name,
    stream: { id: STREAM, to, html, ready: true },
  });
  ryan.typing.setView(1, viewAfterSend("ryan@spotparking.com", "Ryan", "dean@spotparking.com", ""));
  dean.typing.setView(1, viewAfterSend("dean@spotparking.com", "Dean", "ryan@spotparking.com", ""));
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  await settle();
  const streamTopic = `realtime:type:${channelFor(STREAM)}`;
  for (const client of [ryan, dean]) {
    assert.equal(
      client.socket.sent.filter((m) => m.event === "phx_join" && m.topic === streamTopic).length,
      1,
      "stream room joined once, never rejoined when the Message-ID set changed",
    );
    assert.equal(
      client.socket.sent.filter((m) => m.event === "phx_leave" && m.topic === streamTopic).length,
      0,
      "stream room never left during the send cycle",
    );
    client.socket.serverSends({ topic: streamTopic, event: "phx_close", payload: {}, ref: null, join_ref: "stale-join" });
    client.socket.serverSends({ topic: streamTopic, event: "phx_error", payload: {}, ref: null, join_ref: "stale-join" });
  }
  assert.equal(dean.typing.snapshot().streams[0]?.email, "ryan@spotparking.com", "ready survives stale close frames");
  ryan.typing.setView(1, viewAfterSend("ryan@spotparking.com", "Ryan", "dean@spotparking.com", "<div>after send</div>"));
  await settle();
  assert.equal(dean.typing.snapshot().streams[0]?.html, "<div>after send</div>", "typing after send still streams");
  // Sender queues the send: stream flips to sent with the final text so
  // the receiver holds the ghost until the real message lands.
  ryan.typing.setView(1, {
    ids: [MESSAGE, SENT_MESSAGE],
    typing: false,
    email: "ryan@spotparking.com",
    name: "Ryan",
    stream: { id: STREAM, to: "dean@spotparking.com", html: "<div>after send</div>", ready: true, sent: true },
  });
  await settle();
  assert.equal(dean.typing.snapshot().streams[0]?.sent, true, "sent flag crosses to the receiver");
  assert.equal(dean.typing.snapshot().streams[0]?.html, "<div>after send</div>");
  ryan.typing.setView(1, { ids: [MESSAGE, SENT_MESSAGE], typing: false, email: "ryan@spotparking.com", name: "Ryan", stream: null });
  dean.typing.setView(1, { ids: [MESSAGE, SENT_MESSAGE], typing: false, email: "dean@spotparking.com", name: "Dean", stream: null });
  await settle();
  assert.deepEqual(dean.typing.snapshot().streams, []);

  // A stream aimed at a Message-ID room (group thread shape) or at oneself is refused in main.
  const sentBefore = ryan.socket.sent.length;
  ryan.typing.setView(1, {
    ids: [MESSAGE],
    typing: true,
    email: "ryan@spotparking.com",
    name: "Ryan",
    stream: { id: MESSAGE, to: "dean@spotparking.com", html: "secret group text", ready: true },
  });
  ryan.typing.setView(1, {
    ids: [MESSAGE],
    typing: true,
    email: "ryan@spotparking.com",
    name: "Ryan",
    stream: { id: STREAM, to: "ryan@spotparking.com", html: "secret self text", ready: true },
  });
  await settle();
  const leaked = ryan.socket.sent
    .slice(sentBefore)
    .filter((m) => JSON.stringify(m.payload).includes("secret"));
  assert.deepEqual(leaked, []);
  assert.deepEqual(dean.typing.snapshot().streams, []);

  // Stale sweep drops a stream whose sender vanished without clearing.
  ryan.typing.setView(1, view("ryan@spotparking.com", "Ryan", "dean@spotparking.com", "still here"));
  await settle();
  assert.equal(dean.typing.snapshot().streams[0]?.html, "still here");
  await clock.advance(TYPING_STALE_MS + 1);
  dean.typing.sweep();
  assert.deepEqual(dean.typing.snapshot().streams, []);
});

test("live typing group: 3 opted-in of 10 stream to each other; non-opted and Bcc receive nothing; pause retracts", async () => {
  const clock = new FakeClock(START);
  const DISCOVERY = `z8l-stream-v1.${"d".repeat(64)}`;
  const pairRoom = (a: string, b: string) =>
    `z8l-stream-v1.${[a, b].sort().join("").split("").reduce((h, ch) => ((h * 31 + ch.charCodeAt(0)) >>> 0), 7).toString(16).padStart(8, "0").repeat(8)}`;
  const channelFor = (id: string) => {
    let hash = 0;
    for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return hash.toString(16).padStart(8, "0").repeat(4);
  };
  const RYAN = "ryan@spotparking.com";
  const DEAN = "dean@spotparking.com";
  const COOPER = "cooper@spotparking.com";
  const ADA = "a@example.com"; // visible participant, not opted in
  const BCC = "hidden@example.com"; // never a visible participant
  const PARTICIPANTS = [RYAN, DEAN, COOPER, ADA, "b@example.com", "c@example.com", "d@example.com", "e@example.com", "f@example.com", "g@example.com"];

  type Client = {
    socket: FakeSocket;
    typing: ReturnType<typeof createTypingPresence>;
    cursor: number;
    replied: Set<string>;
    registered: string[][];
    deliveredHtml: string[];
  };
  const clients: Client[] = [];
  function makeClient(mailbox: string): Client {
    let socket!: FakeSocket;
    const channel = new RealtimeChannel({
      url: CONFIG.realtimeUrl,
      anonKey: CONFIG.anonKey,
      topic: `gmail:${mailbox.repeat(32)}`,
      jwt: "mailbox-jwt",
      clock,
      createSocket: (url) => {
        socket = new FakeSocket(url);
        return socket;
      },
      onJoined: () => {},
      onChanged: () => {},
      onClosed: () => {},
    });
    const registered: string[][] = [];
    const typing = createTypingPresence({
      config: () => CONFIG,
      accessToken: async () => "token",
      fetch: async (_url, init) => {
        const ids = (JSON.parse(String(init?.body)) as { ids: string[] }).ids;
        registered.push(ids);
        return jsonResponse({
          rooms: ids.map((id) => ({ id, channel: channelFor(id), topic: `type:${channelFor(id)}` })),
          jwt: "typing-jwt",
          expiresAt: Math.floor(clock.now() / 1000) + 3600,
        });
      },
      clock,
      onChange: () => {},
    });
    channel.connect();
    socket.open();
    replyJoin(socket, `realtime:gmail:${mailbox.repeat(32)}`);
    typing.bind(channel);
    const client: Client = { socket, typing, cursor: 0, replied: new Set(), registered, deliveredHtml: [] };
    clients.push(client);
    return client;
  }
  /** Answer joins; route broadcasts only to clients who joined that room (like the relay). */
  async function settle() {
    for (let round = 0; round < 40; round += 1) {
      await tick();
      let moved = false;
      for (const client of clients) {
        for (const message of client.socket.sent) {
          if (message.event !== "phx_join" || !message.ref || client.replied.has(message.ref)) continue;
          client.replied.add(message.ref);
          replyJoin(client.socket, message.topic);
          moved = true;
        }
      }
      for (const client of clients) {
        while (client.cursor < client.socket.sent.length) {
          const message = client.socket.sent[client.cursor++]!;
          if (message.event !== "broadcast") continue;
          for (const other of clients) {
            if (other === client) continue;
            const joined = other.socket.sent.some((m) => m.event === "phx_join" && m.topic === message.topic);
            if (!joined) continue;
            const html = message.payload?.payload?.html;
            if (typeof html === "string" && html) other.deliveredHtml.push(html);
            other.socket.serverSends({ topic: message.topic, event: "broadcast", payload: message.payload });
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  }

  const ryan = makeClient("a");
  const dean = makeClient("b");
  const cooper = makeClient("c");
  const ada = makeClient("d");
  const bcc = makeClient("e");
  const opted = [
    { client: ryan, email: RYAN, name: "Ryan" },
    { client: dean, email: DEAN, name: "Dean" },
    { client: cooper, email: COOPER, name: "Cooper" },
  ];
  const discoveryView = (email: string, name: string, html = "") => ({
    ids: [MESSAGE],
    typing: false,
    email,
    name,
    streams: [{ id: DISCOVERY, to: PARTICIPANTS.filter((p) => p !== email), html, ready: true }],
  });

  // All three opted in announce ready on the discovery room. Ryan's view
  // (buggy/hostile) tries to put text on the multi-addressee announcement:
  // main strips it. Ada (not opted in) and Bcc join only the dots room.
  ryan.typing.setView(1, discoveryView(RYAN, "Ryan", "secret discovery text"));
  dean.typing.setView(1, discoveryView(DEAN, "Dean"));
  cooper.typing.setView(1, discoveryView(COOPER, "Cooper"));
  ada.typing.setView(1, { ids: [MESSAGE], typing: false, email: ADA, name: "Ada", streams: [] });
  bcc.typing.setView(1, { ids: [MESSAGE], typing: false, email: BCC, name: "Hidden", streams: [] });
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  await settle();

  for (const { client, email } of opted) {
    const readyFrom = client.typing.snapshot().streams
      .filter((stream) => stream.ids.includes(DISCOVERY))
      .map((stream) => stream.email)
      .sort();
    assert.deepEqual(readyFrom, opted.map((o) => o.email).filter((e) => e !== email).sort(), `${email} sees the other two ready`);
  }
  assert.deepEqual(ada.typing.snapshot().streams, [], "non-opted participant receives no stream");
  assert.deepEqual(bcc.typing.snapshot().streams, [], "Bcc receives no stream");
  for (const client of [ada, bcc]) {
    assert.ok(
      client.registered.flat().every((id) => !id.startsWith("z8l-stream-v1.")),
      "non-opted/Bcc never join a stream room",
    );
    assert.deepEqual(client.deliveredHtml, [], "no draft text delivered to non-opted/Bcc");
  }
  const allBroadcasts = clients.flatMap((client) => client.socket.sent.filter((m) => m.event === "broadcast"));
  assert.ok(!JSON.stringify(allBroadcasts).includes("secret discovery text"), "multi-addressee text stripped in main");
  assert.ok(!JSON.stringify(allBroadcasts).includes(BCC), "Bcc is never named in a payload");

  // Ryan reply-alls with rich text; Dean and Cooper write at the same time.
  const pairView = (email: string, name: string, drafts: Record<string, string>) => ({
    ids: [MESSAGE],
    typing: true,
    email,
    name,
    streams: [
      { id: DISCOVERY, to: PARTICIPANTS.filter((p) => p !== email), html: "", ready: true },
      ...Object.entries(drafts).map(([peer, html]) => ({ id: pairRoom(email, peer), to: [peer], html, ready: true })),
    ],
  });
  ryan.typing.setView(1, pairView(RYAN, "Ryan", {
    [DEAN]: "<div><strong>hello</strong> both<br>next line</div><script>alert(1)</script>",
    [COOPER]: "<div><strong>hello</strong> both<br>next line</div><script>alert(1)</script>",
  }));
  dean.typing.setView(1, pairView(DEAN, "Dean", { [RYAN]: "<div>Dean <em>writing</em></div>", [COOPER]: "<div>Dean <em>writing</em></div>" }));
  cooper.typing.setView(1, pairView(COOPER, "Cooper", { [RYAN]: "<ul><li>Cooper</li></ul>", [DEAN]: "<ul><li>Cooper</li></ul>" }));
  await clock.advance(TYPING_JOIN_DEBOUNCE_MS);
  await settle();

  const ghostHtml = (client: Client) =>
    client.typing.snapshot().streams.filter((s) => s.html).map((s) => [s.email, s.html]).sort();
  assert.deepEqual(ghostHtml(ryan), [
    [COOPER, "<ul><li>Cooper</li></ul>"],
    [DEAN, "<div>Dean <em>writing</em></div>"],
  ], "two simultaneous rich-text ghosts");
  assert.deepEqual(ghostHtml(dean), [
    [COOPER, "<ul><li>Cooper</li></ul>"],
    [RYAN, "<div><strong>hello</strong> both<br>next line</div>"],
  ]);
  assert.deepEqual(ada.typing.snapshot().streams, []);
  assert.deepEqual(ada.deliveredHtml, [], "non-opted still receives no text");
  assert.deepEqual(bcc.deliveredHtml, [], "Bcc still receives no text");

  // Reply-only: Ryan streams to Dean alone; Cooper must not receive it.
  ryan.typing.setView(1, pairView(RYAN, "Ryan", { [DEAN]: "<div>just for Dean</div>" }));
  await settle();
  assert.ok(ghostHtml(dean).some(([, html]) => html.includes("just for Dean")));
  assert.ok(!ghostHtml(cooper).some(([, html]) => html.includes("just for Dean")), "reply-only draft never reaches non-addressee");
  assert.ok(!cooper.deliveredHtml.some((html) => html.includes("just for Dean")));

  // Pause: Dean retracts everything; Ryan and Cooper drop Dean at once.
  dean.typing.setView(1, { ids: [MESSAGE], typing: false, email: DEAN, name: "Dean", streams: [] });
  await settle();
  assert.ok(!ryan.typing.snapshot().streams.some((s) => s.email === DEAN), "paused peer retracts ready + ghost");
  assert.ok(!cooper.typing.snapshot().streams.some((s) => s.email === DEAN));
});
