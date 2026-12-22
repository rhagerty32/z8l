import assert from "node:assert/strict";
import test from "node:test";
import { FrameDecoder, encodeEncryptedFrame, encodeJsonFrame } from "./framing.js";
import { FRAME_ENCRYPTED, FRAME_JSON, MAX_FRAME_BYTES } from "./protocol.js";

test("frames survive arbitrary socket chunking", () => {
  const wire = Buffer.concat([
    encodeJsonFrame({ t: "hello", v: 1 }),
    encodeEncryptedFrame(new Uint8Array([1, 2, 3, 4, 5])),
    encodeJsonFrame({ t: "welcome" }),
  ]);
  const decoder = new FrameDecoder();
  const frames = [];
  for (let i = 0; i < wire.length; i += 3) {
    frames.push(...decoder.push(wire.subarray(i, i + 3)));
  }
  assert.equal(frames.length, 3);
  assert.equal(frames[0]!.type, FRAME_JSON);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(frames[0]!.payload)), { t: "hello", v: 1 });
  assert.equal(frames[1]!.type, FRAME_ENCRYPTED);
  assert.deepEqual([...frames[1]!.payload], [1, 2, 3, 4, 5]);
  assert.equal(frames[2]!.type, FRAME_JSON);
});

test("partial frame waits for the rest", () => {
  const wire = encodeJsonFrame({ t: "ops", ops: [1, 2, 3] });
  const decoder = new FrameDecoder();
  assert.deepEqual(decoder.push(wire.subarray(0, 4)), []);
  assert.deepEqual(decoder.push(wire.subarray(4, 7)), []);
  assert.equal(decoder.push(wire.subarray(7)).length, 1);
});

test("oversized and unknown-type frames throw", () => {
  const decoder = new FrameDecoder();
  const header = Buffer.alloc(5);
  header.writeUInt32BE(MAX_FRAME_BYTES + 1, 0);
  header[4] = FRAME_JSON;
  assert.throws(() => decoder.push(header), /too large/);

  const decoder2 = new FrameDecoder();
  const bad = Buffer.alloc(5);
  bad.writeUInt32BE(0, 0);
  bad[4] = 0x7f;
  assert.throws(() => decoder2.push(bad), /unknown frame type/);
});
