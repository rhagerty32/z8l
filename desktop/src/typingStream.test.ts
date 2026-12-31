import assert from "node:assert/strict";
import test from "node:test";
import {
  STREAM_TEXT_CAP,
  groupReadyRoomId,
  groupReadyRoomSeed,
  isStreamRoomId,
  GHOST_HOLD_MS,
  liveTypingIconState,
  nextHeldGhosts,
  readyStreamPeers,
  sanitizeStreamHtml,
  sanitizeStreamText,
  streamAudience,
  streamHtmlFromText,
  streamRoomId,
  streamRoomSeed,
  streamsForThread,
  visibleStreamParticipants,
} from "./typingStream.ts";

const RYAN = "ryan@spotparking.com";
const DEAN = "dean@spotparking.com";
const COOPER = "cooper@spotparking.com";
const BCC = "hidden@example.com";
const ROOT = "CABc123@mail.example";
// 10 visible participants; only Ryan, Dean, and Cooper opted in.
const TEN = [
  RYAN, DEAN, COOPER,
  "a@example.com", "b@example.com", "c@example.com", "d@example.com",
  "e@example.com", "f@example.com", "g@example.com",
];

test("participants: visible From/To/Cc set, sorted; Bcc-only self never streams", () => {
  assert.deepEqual(
    visibleStreamParticipants({ participantEmails: [...TEN].reverse(), selfEmails: [RYAN] }),
    [...TEN].sort(),
  );
  // We were only Bcc'd: self is not a visible participant.
  assert.equal(visibleStreamParticipants({ participantEmails: TEN, selfEmails: [BCC] }), null);
  assert.equal(visibleStreamParticipants({ participantEmails: [RYAN], selfEmails: [RYAN] }), null);
  assert.equal(visibleStreamParticipants({ participantEmails: TEN, selfEmails: [] }), null);
  assert.deepEqual(
    visibleStreamParticipants({ participantEmails: [RYAN, DEAN.toUpperCase(), "junk"], selfEmails: [RYAN] }),
    [DEAN, RYAN].sort(),
  );
});

test("audience: visible To/Cc participants only; Bcc and added recipients excluded", () => {
  const participants = [...TEN].sort();
  assert.deepEqual(
    streamAudience({
      addressing: { to: [DEAN], cc: [COOPER, "a@example.com"], bcc: [BCC] },
      selfEmails: [RYAN],
      participants,
    }),
    [DEAN, COOPER, "a@example.com"],
    "Bcc is never in the audience",
  );
  assert.deepEqual(
    streamAudience({
      addressing: { to: [DEAN, "new@example.com", RYAN], cc: [], bcc: [] },
      selfEmails: [RYAN],
      participants,
    }),
    [DEAN],
    "a newly added recipient gets nothing until they are a thread participant",
  );
  assert.deepEqual(
    streamAudience({ addressing: { to: [], cc: [], bcc: [DEAN] }, selfEmails: [RYAN], participants }),
    [],
    "Bcc-only addressing streams to nobody",
  );
});

test("discovery room: same for every participant, changes when the set changes", async () => {
  const mine = await groupReadyRoomId(TEN, ROOT);
  const theirs = await groupReadyRoomId([...TEN].reverse(), `<${ROOT}>`);
  assert.ok(mine && isStreamRoomId(mine));
  assert.equal(mine, theirs);
  assert.notEqual(mine, await groupReadyRoomId([...TEN, "new@example.com"], ROOT), "adding a recipient moves the room");
  assert.notEqual(mine, await groupReadyRoomId(TEN.slice(1), ROOT), "dropping a participant moves the room");
  assert.notEqual(mine, await groupReadyRoomId(TEN, "other@mail.example"));
  assert.equal(await groupReadyRoomId([RYAN, DEAN], ROOT), null, "1:1 uses the pair room, no discovery");
  assert.equal(groupReadyRoomSeed(TEN, ""), null);
});

test("pair room: same from both sides, bound to the pair and the thread", async () => {
  const mine = await streamRoomId(RYAN, DEAN, ROOT);
  const theirs = await streamRoomId(DEAN.toUpperCase(), RYAN, `<${ROOT}>`);
  assert.ok(mine && isStreamRoomId(mine));
  assert.equal(mine, theirs);
  assert.notEqual(mine, await streamRoomId(RYAN, COOPER, ROOT));
  assert.notEqual(mine, await streamRoomId(RYAN, DEAN, "other@mail.example"));
  assert.equal(await streamRoomId(RYAN, RYAN, ROOT), null);
  assert.equal(await streamRoomId(RYAN, DEAN, ""), null);
  assert.equal(streamRoomSeed("not-an-email", DEAN, ROOT), null);
  assert.equal(isStreamRoomId(ROOT), false);
});

async function groupGate() {
  const participants = [...TEN].sort();
  const readyRoomId = await groupReadyRoomId(participants, ROOT);
  const pairRoomIds = new Map<string, string>();
  for (const peer of [DEAN, COOPER]) pairRoomIds.set(peer, (await streamRoomId(RYAN, peer, ROOT))!);
  return { participants, readyRoomId, pairRoomIds };
}

test("ready peers: only opted-in visible participants who announced on the discovery room", async () => {
  const { participants, readyRoomId, pairRoomIds } = await groupGate();
  const announce = (email: string, to: string[], ids: string[]) => ({
    email, to, html: "", ready: true, ids,
  });
  const streams = [
    announce(DEAN, participants.filter((e) => e !== DEAN), [readyRoomId!]),
    announce(COOPER, participants.filter((e) => e !== COOPER), [readyRoomId!]),
    announce(BCC, [RYAN], [readyRoomId!]), // Bcc/outsider: ignored
    announce("a@example.com", [DEAN], [readyRoomId!]), // not addressed to us
    announce("b@example.com", [RYAN], [pairRoomIds.get(DEAN)!]), // pair room alone is not group ready
  ];
  const base = { enabled: true, selfEmails: [RYAN], participants, readyRoomId, pairRoomIds, streams };
  assert.deepEqual(readyStreamPeers(base), [COOPER, DEAN].sort(), "3 of 10 opted in: the other two are ready");
  assert.deepEqual(readyStreamPeers({ ...base, enabled: false }), [], "opt-out / paused: nobody is ready");
  assert.deepEqual(readyStreamPeers({ ...base, participants: null }), []);
});

test("ghosts: multiple simultaneous typists, participant + single-addressee + pair room only", async () => {
  const { participants, readyRoomId, pairRoomIds } = await groupGate();
  const stream = (email: string, to: string[], html: string, ids: string[]) => ({
    email, to, html, ready: true, ids,
  });
  const dean = stream(DEAN, [RYAN], "<div><strong>hi</strong><br>there</div>", [pairRoomIds.get(DEAN)!]);
  const cooper = stream(COOPER, [RYAN], "<div>me too</div>", [pairRoomIds.get(COOPER)!]);
  const streams = [
    dean,
    cooper,
    stream(BCC, [RYAN], "bcc secret", [pairRoomIds.get(DEAN)!]),
    stream("a@example.com", [RYAN, DEAN], "group text", [pairRoomIds.get(DEAN)!]),
    stream(DEAN, [COOPER], "not for ryan", [pairRoomIds.get(DEAN)!]),
    stream(COOPER, [RYAN], "wrong room", [readyRoomId!]),
  ];
  const base = { enabled: true, selfEmails: [RYAN], participants, readyRoomId, pairRoomIds, streams };
  assert.deepEqual(streamsForThread(base), [cooper, dean].sort((x, y) => x.email.localeCompare(y.email)));
  assert.deepEqual(streamsForThread({ ...base, enabled: false }), [], "paused/opted out renders nothing");
});

test("icon states: waiting, ready, streaming, paused", () => {
  assert.equal(liveTypingIconState({ paused: false, readyCount: 0, streaming: false }), "waiting");
  assert.equal(liveTypingIconState({ paused: false, readyCount: 2, streaming: false }), "ready");
  assert.equal(liveTypingIconState({ paused: false, readyCount: 2, streaming: true }), "streaming");
  assert.equal(liveTypingIconState({ paused: false, readyCount: 0, streaming: true }), "waiting");
  assert.equal(liveTypingIconState({ paused: true, readyCount: 2, streaming: true }), "paused");
});

test("cap: plain text, controls stripped, tail wins past 500", () => {
  assert.equal(sanitizeStreamText("  hello\r\nworld\u0007  "), "hello\nworld");
  assert.equal(sanitizeStreamText("a".repeat(STREAM_TEXT_CAP)).length, STREAM_TEXT_CAP);
  const long = sanitizeStreamText(`${"a".repeat(600)}tail`);
  assert.equal(long.length, STREAM_TEXT_CAP);
  assert.ok(long.startsWith("…"));
  assert.ok(long.endsWith("tail"));
  assert.equal(sanitizeStreamText("   "), "");
});

test("rich text: formatting and newlines survive, unsafe markup does not", () => {
  assert.equal(
    sanitizeStreamHtml('<div onclick="x()"><strong>Bold</strong><br><a href="javascript:alert(1)">bad</a> <a href="https://example.com">good</a><script>alert(1)</script><img src=x onerror=alert(1)></div>'),
    '<div><strong>Bold</strong><br><a>bad</a> <a href="https://example.com" target="_blank" rel="noreferrer noopener">good</a></div>',
  );
  assert.equal(sanitizeStreamHtml('<span style="color:#f00;background:url(javascript:x);font-weight:700">red</span>'), '<span style="color:#f00;font-weight:700">red</span>');
  assert.equal(streamHtmlFromText("one\ntwo"), "one<br>two");
  assert.equal(sanitizeStreamHtml("<div><strong>unclosed"), "<div><strong>unclosed</strong></div>");
});

test("sent ghost holds until the real message lands, then replaces in place", () => {
  const sent = { email: DEAN, name: "Dean", to: [RYAN], html: "<div>final</div>", ready: true, sent: true, ids: ["room"] };
  const before = [{ id: "m1", from: DEAN }, { id: "m2", from: RYAN }];
  let state = nextHeldGhosts({ held: [], expired: [] }, [sent], before, 1_000);
  assert.deepEqual(state.held.map((g) => [g.email, g.html, g.baselineIds]), [[DEAN, "<div>final</div>", ["m1"]]]);
  assert.deepEqual(state.replacedIds, []);
  // Sender stops broadcasting; ghost stays.
  state = nextHeldGhosts(state, [], before, 5_000);
  assert.equal(state.held.length, 1);
  // Real message lands: hold clears and reports the replacement.
  state = nextHeldGhosts(state, [], [...before, { id: "m3", from: DEAN }], 6_000);
  assert.deepEqual(state.held, []);
  assert.deepEqual(state.replacedIds, ["m3"]);
});

test("sent ghost times out and cannot be resurrected by the same broadcast", () => {
  const sent = { email: DEAN, name: "Dean", to: [RYAN], html: "<div>final</div>", ready: true, sent: true, ids: ["room"] };
  let state = nextHeldGhosts({ held: [], expired: [] }, [sent], [], 0);
  state = nextHeldGhosts(state, [sent], [], GHOST_HOLD_MS);
  assert.deepEqual(state.held, [], "timeout fallback drops the ghost");
  state = nextHeldGhosts(state, [sent], [], GHOST_HOLD_MS + 1_000);
  assert.deepEqual(state.held, [], "still-broadcasting sender does not resurrect it");
  // A new draft from the sender clears any hold at once.
  state = nextHeldGhosts({ held: [], expired: [] }, [sent], [], 0);
  state = nextHeldGhosts(state, [{ ...sent, sent: false, html: "<div>next</div>" }], [], 1_000);
  assert.deepEqual(state.held, []);
});
