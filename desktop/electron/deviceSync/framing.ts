import { FRAME_ENCRYPTED, FRAME_JSON, MAX_FRAME_BYTES } from "./protocol.js";

/**
 * Wire framing: 4-byte BE payload length + 1-byte type + payload.
 * Types: 0x01 JSON control, 0x02 encrypted record. Max payload 8 MB.
 */

export type Frame = { type: number; payload: Uint8Array };

export function encodeFrame(type: number, payload: Uint8Array): Buffer {
  if (payload.length > MAX_FRAME_BYTES) throw new Error("frame too large");
  const out = Buffer.allocUnsafe(5 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  out[4] = type;
  out.set(payload, 5);
  return out;
}

export function encodeJsonFrame(value: unknown): Buffer {
  return encodeFrame(FRAME_JSON, new TextEncoder().encode(JSON.stringify(value)));
}

export function encodeEncryptedFrame(record: Uint8Array): Buffer {
  return encodeFrame(FRAME_ENCRYPTED, record);
}

/** Incremental decoder: feed socket chunks, get whole frames back. */
export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  /** Throws on an oversized or unknown-type frame; caller closes the socket. */
  push(chunk: Uint8Array): Frame[] {
    this.buffer = this.buffer.length
      ? Buffer.concat([this.buffer, Buffer.from(chunk)])
      : Buffer.from(chunk);
    const frames: Frame[] = [];
    for (;;) {
      if (this.buffer.length < 5) break;
      const length = this.buffer.readUInt32BE(0);
      if (length > MAX_FRAME_BYTES) throw new Error("frame too large");
      const type = this.buffer[4]!;
      if (type !== FRAME_JSON && type !== FRAME_ENCRYPTED) throw new Error("unknown frame type");
      if (this.buffer.length < 5 + length) break;
      frames.push({ type, payload: new Uint8Array(this.buffer.subarray(5, 5 + length)) });
      this.buffer = this.buffer.subarray(5 + length);
    }
    return frames;
  }
}
