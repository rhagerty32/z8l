/**
 * Decode delimited-text bytes: UTF-8 (with or without BOM), UTF-16 LE/BE with BOM, and
 * Windows-1252 when the bytes aren't valid UTF-8 (common for CSV exported on Windows).
 */

export type DecodedText = { text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" };

/** Bytes 0x80–0x9F. WHATWG windows-1252. Node 24's TextDecoder leaves these as C1 controls. */
const CP1252_C1 = [
  "\u20AC", "\u0081", "\u201A", "\u0192", "\u201E", "\u2026", "\u2020", "\u2021",
  "\u02C6", "\u2030", "\u0160", "\u2039", "\u0152", "\u008D", "\u017D", "\u008F",
  "\u0090", "\u2018", "\u2019", "\u201C", "\u201D", "\u2022", "\u2013", "\u2014",
  "\u02DC", "\u2122", "\u0161", "\u203A", "\u0153", "\u009D", "\u017E", "\u0178",
];

export function decodeWindows1252(bytes: Uint8Array): string {
  const text = new TextDecoder("windows-1252").decode(bytes);
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out += code >= 0x80 && code <= 0x9f ? CP1252_C1[code - 0x80] : ch;
  }
  return out;
}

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
    return { text: decodeWindows1252(bytes), encoding: "windows-1252" };
  }
}
