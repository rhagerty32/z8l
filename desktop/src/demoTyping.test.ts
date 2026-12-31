import assert from "node:assert/strict";
import test from "node:test";
import {
  DEMO_CYCLE_MS,
  DEMO_DEAN_THREAD_ID,
  DEMO_STREAM_TEXT,
  DEMO_WORDS,
  demoFrameAt,
  demoTypingEnabled,
} from "./demoTyping.ts";

const base = {
  dev: true,
  uiPreview: false,
  conversationID: DEMO_DEAN_THREAD_ID,
  search: "",
  stored: null,
};

test("demo is off in release builds, whatever the thread or flags say", () => {
  assert.equal(demoTypingEnabled({ ...base, dev: false }), false);
  assert.equal(
    demoTypingEnabled({ ...base, dev: false, search: "?demo=dean", stored: "on" }),
    false,
  );
});

test("demo runs in Ryan's Dean thread in dev, and in the preview fixture", () => {
  assert.equal(demoTypingEnabled(base), true);
  assert.equal(
    demoTypingEnabled({ ...base, dev: false, uiPreview: true, conversationID: "pv-bubbles-dean" }),
    true,
  );
  assert.equal(demoTypingEnabled({ ...base, conversationID: "some-other-thread" }), false);
});

test("demo opt-in and opt-out flags win over the thread default", () => {
  assert.equal(
    demoTypingEnabled({ ...base, conversationID: "other", search: "?demo=dean" }),
    true,
  );
  assert.equal(demoTypingEnabled({ ...base, conversationID: "other", stored: "on" }), true);
  assert.equal(demoTypingEnabled({ ...base, search: "?demo=off" }), false);
  assert.equal(demoTypingEnabled({ ...base, stored: "off" }), false);
});

test("frame timeline: dots, then words, then hold, then rest, then loops", () => {
  assert.deepEqual(demoFrameAt(0), { phase: "dots", words: 0, text: "" });
  const first = demoFrameAt(1_700);
  assert.equal(first.phase, "stream");
  assert.equal(first.words, 1);
  assert.equal(first.text, DEMO_WORDS[0]);
  const mid = demoFrameAt(1_700 + 240 * 5);
  assert.equal(mid.words, 6);
  assert.ok(DEMO_STREAM_TEXT.startsWith(mid.text));
  const hold = demoFrameAt(1_700 + DEMO_WORDS.length * 240 + 100);
  assert.equal(hold.phase, "hold");
  assert.equal(hold.text, DEMO_STREAM_TEXT);
  assert.equal(demoFrameAt(DEMO_CYCLE_MS - 100).phase, "rest");
  assert.equal(demoFrameAt(DEMO_CYCLE_MS).phase, "dots");
});

test("reduced motion shows the full ghost text at once, no word drip", () => {
  const frame = demoFrameAt(1_800, true);
  assert.equal(frame.phase, "stream");
  assert.equal(frame.text, DEMO_STREAM_TEXT);
});
