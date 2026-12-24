/** One JSON line from the dictation helper. */
export type DictationLine =
  | { type: "ready" }
  | { type: "phase"; message: string }
  | { type: "result"; text: string; final: boolean }
  | { type: "error"; message: string }
  | { type: "fallback"; message: string }
  | { type: "end" };

export type DictationFold = { stable: string };

/**
 * A result is either the whole hypothesis so far, or only the new tail.
 * A hypothesis that already starts with the committed text replaces the
 * display. Anything else is appended.
 */
export function foldDictation(
  state: DictationFold,
  piece: string,
  isFinal: boolean,
): { state: DictationFold; text: string } {
  const text = piece.startsWith(state.stable) ? piece : state.stable + piece;
  if (!isFinal) return { state, text };
  return { state: { stable: text }, text };
}

export function parseDictationLine(line: string): DictationLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.type === "ready" || raw.type === "end") return { type: raw.type };
  if (raw.type === "phase" && typeof raw.message === "string") return { type: "phase", message: raw.message };
  if (raw.type === "error" && typeof raw.message === "string") return { type: "error", message: raw.message };
  if (raw.type === "fallback" && typeof raw.message === "string") return { type: "fallback", message: raw.message };
  if (raw.type === "result" && typeof raw.text === "string" && typeof raw.final === "boolean") {
    return { type: "result", text: raw.text, final: raw.final };
  }
  return null;
}

/** Length-prefixed little-endian Float32 frame. A zero length tells the helper to finish. */
export function encodePcmFrame(samples: Float32Array): Buffer {
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(samples.byteLength, 0);
  const body = Buffer.allocUnsafe(samples.byteLength);
  new Uint8Array(body.buffer, body.byteOffset, body.byteLength).set(
    new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
  );
  return Buffer.concat([header, body]);
}

export function encodeEndFrame(): Buffer {
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(0, 0);
  return header;
}
