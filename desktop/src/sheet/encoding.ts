/**
 * Decode delimited-text bytes: UTF-8 (with or without BOM), UTF-16 LE/BE with BOM, and
 * Windows-1252 when the bytes aren't valid UTF-8 (common for CSV exported on Windows).
 */

export type DecodedText = { text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" };

export function decodeDelimitedBytes(bytes: Uint8Array): DecodedText {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  // UTF-16 without a BOM: ASCII-heavy text has a NUL in every other byte.
  const probe = bytes.subarray(0, 4096);
  if (probe.length >= 4) {
    let evenNul = 0;
    let oddNul = 0;
    for (let i = 0; i < probe.length; i++) {
      if (probe[i] !== 0) continue;
      if (i % 2 === 0) evenNul++;
      else oddNul++;
    }
    const half = probe.length / 2;
    if (oddNul > half * 0.6 && evenNul < half * 0.1) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
    if (evenNul > half * 0.6 && oddNul < half * 0.1) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}
