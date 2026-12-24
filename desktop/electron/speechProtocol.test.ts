import assert from "node:assert/strict";
import test from "node:test";
import { encodeEndFrame, encodePcmFrame, foldDictation, parseDictationLine } from "./speechProtocol.js";

test("foldDictation replaces the volatile tail and keeps final pieces", () => {
  let state = { stable: "" };
  let text = "";
  ({ state, text } = foldDictation(state, "hel", false));
  assert.equal(text, "hel");
  ({ state, text } = foldDictation(state, "hello ", false));
  assert.equal(text, "hello ");
  assert.equal(state.stable, "");
  ({ state, text } = foldDictation(state, "hello ", true));
  assert.equal(text, "hello ");
  assert.equal(state.stable, "hello ");
  ({ state, text } = foldDictation(state, "there", false));
  assert.equal(text, "hello there");
  ({ state, text } = foldDictation(state, "there.", true));
  assert.equal(text, "hello there.");
});

test("foldDictation keeps a growing full hypothesis without repeating it", () => {
  let state = { stable: "" };
  let text = "";
  ({ state, text } = foldDictation(state, "Hello", false));
  ({ state, text } = foldDictation(state, "Hello, this is a test", false));
  assert.equal(text, "Hello, this is a test");
  ({ state, text } = foldDictation(state, "Hello, this is a test", true));
  assert.equal(state.stable, "Hello, this is a test");
  ({ state, text } = foldDictation(state, "Hello, this is a test again", false));
  assert.equal(text, "Hello, this is a test again");
  assert.equal(state.stable, "Hello, this is a test");
});

test("parseDictationLine accepts helper events and drops junk", () => {
  assert.deepEqual(parseDictationLine('{"type":"ready"}'), { type: "ready" });
  assert.deepEqual(parseDictationLine('{"type":"fallback","message":"Parakeet failed"}'), {
    type: "fallback",
    message: "Parakeet failed",
  });
  assert.deepEqual(parseDictationLine('{"type":"result","text":"hi","final":false}'), {
    type: "result",
    text: "hi",
    final: false,
  });
  assert.equal(parseDictationLine(""), null);
  assert.equal(parseDictationLine("not json"), null);
  assert.equal(parseDictationLine('{"type":"result","text":1,"final":true}'), null);
});

test("pcm frames are little-endian float32 with a length prefix", () => {
  const frame = encodePcmFrame(Float32Array.of(0.5, -1));
  assert.equal(frame.readUInt32LE(0), 8);
  assert.equal(frame.readFloatLE(4), 0.5);
  assert.equal(frame.readFloatLE(8), -1);
  assert.equal(encodeEndFrame().readUInt32LE(0), 0);
  assert.equal(encodeEndFrame().length, 4);
});
