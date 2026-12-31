import assert from "node:assert/strict";
import test from "node:test";
import {
  STREAM_TEXT_CAP,
  counterpartStreamReady,
  isStreamRoomId,
  pairwiseCounterpart,
  sanitizeStreamHtml,
  sanitizeStreamText,
  streamHtmlFromText,
  streamForThread,
  streamRoomId,
  streamRoomSeed,
} from "./typingStream.ts";

const RYAN = "ryan@spotparking.com";
const DEAN = "dean@spotparking.com";
const ROOT = "CABc123@mail.example";

function pair(over: Partial<Parameters<typeof pairwiseCounterpart>[0]> = {}) {
  return pairwiseCounterpart({
    participantEmails: [RYAN, DEAN],
    selfEmails: [RYAN],
    addressing: { to: [DEAN], cc: [], bcc: [] },
    ...over,
  });
}

test("pairwise: exactly one other participant, addressed alone", () => {
  assert.equal(pair(), DEAN);
  assert.equal(pair({ participantEmails: [DEAN, RYAN, DEAN.toUpperCase()] }), DEAN);
  assert.equal(pair({ selfEmails: [RYAN, "ry2402@gmail.com"], participantEmails: [RYAN, "ry2402@gmail.com", DEAN] }), DEAN);
});

test("pairwise: group threads and extra recipients never stream", () => {
  assert.equal(pair({ participantEmails: [RYAN, DEAN, "cooper@spotparking.com"] }), null);
  assert.equal(pair({ addressing: { to: [DEAN], cc: ["cooper@spotparking.com"], bcc: [] } }), null);
  assert.equal(pair({ addressing: { to: [DEAN], cc: [], bcc: ["log@example.com"] } }), null);
  assert.equal(pair({ addressing: { to: [DEAN, "cooper@spotparking.com"], cc: [], bcc: [] } }), null);
  assert.equal(pair({ addressing: { to: ["cooper@spotparking.com"], cc: [], bcc: [] } }), null);
  assert.equal(pair({ participantEmails: [RYAN] }), null);
  assert.equal(pair({ selfEmails: [] }), null);
});

test("room id: same from both sides, bound to the pair and the thread", async () => {
  const mine = await streamRoomId(RYAN, DEAN, ROOT);
  const theirs = await streamRoomId(DEAN.toUpperCase(), RYAN, `<${ROOT}>`);
  assert.ok(mine && isStreamRoomId(mine));
  assert.equal(mine, theirs);
  assert.notEqual(mine, await streamRoomId(RYAN, "cooper@spotparking.com", ROOT));
  assert.notEqual(mine, await streamRoomId(RYAN, DEAN, "other@mail.example"));
  assert.equal(await streamRoomId(RYAN, RYAN, ROOT), null);
  assert.equal(await streamRoomId(RYAN, DEAN, ""), null);
  assert.equal(streamRoomSeed("not-an-email", DEAN, ROOT), null);
  // The seed itself never contains draft text and is not a Message-ID room.
  assert.equal(isStreamRoomId(ROOT), false);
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

test("render gating: opt-in, expected counterpart, addressed to me, this room", async () => {
  const roomId = await streamRoomId(RYAN, DEAN, ROOT);
  const stream = { email: DEAN, to: RYAN, html: "hi", ready: true, ids: [roomId!] };
  const base = { enabled: true, selfEmail: RYAN, counterpart: DEAN, roomId, streams: [stream] };
  assert.equal(streamForThread(base), stream);
  assert.equal(counterpartStreamReady(base), true);
  assert.equal(streamForThread({ ...base, enabled: false }), null, "receiver opt-out hides text");
  assert.equal(
    streamForThread({ ...base, streams: [{ ...stream, email: "cooper@spotparking.com" }] }),
    null,
    "a third party claiming the room is not rendered",
  );
  assert.equal(streamForThread({ ...base, streams: [{ ...stream, to: DEAN }] }), null);
  assert.equal(streamForThread({ ...base, streams: [{ ...stream, ids: [ROOT] }] }), null);
  assert.equal(streamForThread({ ...base, streams: [{ ...stream, ready: false }] }), null);
  assert.equal(streamForThread({ ...base, counterpart: null }), null);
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
