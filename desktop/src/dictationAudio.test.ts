import assert from "node:assert/strict";
import test from "node:test";
import { createDownsampler, dictationBubbles, noteDictationLevel } from "./dictationAudio.ts";

test("createDownsampler emits one sample per 16 kHz step", () => {
  const push = createDownsampler(48_000);
  const input = new Float32Array(48);
  input[0] = 1;
  input[3] = 1;
  const out = push(input);
  assert.equal(out.length, 16);
  assert.ok(Math.abs(out[0] - 1) < 1e-6);
  assert.ok(Math.abs(out[1] - 1) < 1e-6);
});

test("noteDictationLevel shifts history and writes the newest loudness", () => {
  const history = [0.2, 0.4];
  noteDictationLevel(history, Float32Array.of(0, 0, 0));
  assert.equal(history[0], 0.4);
  assert.equal(history[1], 0);
  noteDictationLevel(history, Float32Array.of(1, -1));
  assert.equal(history[1], 1);
});

test("dictationBubbles keeps finished sentences and a live tail", () => {
  assert.deepEqual(dictationBubbles("", "Hello"), [{ text: "Hello", live: true }]);
  assert.deepEqual(dictationBubbles("Hello there.", "Hello there. And"), [
    { text: "Hello there.", live: false },
    { text: "And", live: true },
  ]);
});

test("createDownsampler carries a partial window into the next chunk", () => {
  const push = createDownsampler(48_000);
  assert.equal(push(Float32Array.of(1)).length, 0);
  const rest = new Float32Array(5);
  const out = push(rest);
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0] - 1) < 1e-6);
});
