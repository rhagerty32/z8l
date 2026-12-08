/**
 * Small XML scanner for OOXML parts. Avoids DOMParser so the same code runs in a worker and in
 * Node tests. Elements match with or without a namespace prefix (<sheet>, <x:sheet>).
 */

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXmlEntities(text: string): string {
  if (text.indexOf("&") < 0) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED[body] ?? whole;
  });
}

/** Read attributes of a start tag's attribute text into a map (names without prefix, lower-cased prefixes dropped). */
export function parseAttrs(attrText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText))) {
    const name = m[1].includes(":") ? m[1].slice(m[1].indexOf(":") + 1) : m[1];
    out[name] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type XmlElement = { attrs: Record<string, string>; inner: string; selfClosing: boolean };

/**
 * Iterate elements with local name `local`. `inner` is the raw content between start and end tag
 * (empty for self-closing tags). Nested same-name elements are not expected in OOXML parts we read.
 */
export function* elements(xml: string, local: string): Generator<XmlElement> {
  const l = escapeRe(local);
  const re = new RegExp(`<(?:[\\w.-]+:)?${l}(?=[\\s/>])([^>]*?)(/?)>`, "g");
  const close = new RegExp(`</(?:[\\w.-]+:)?${l}\\s*>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const selfClosing = m[2] === "/";
    const attrs = parseAttrs(m[1]);
    if (selfClosing) {
      yield { attrs, inner: "", selfClosing: true };
      continue;
    }
    close.lastIndex = re.lastIndex;
    const c = close.exec(xml);
    if (!c) {
      yield { attrs, inner: xml.slice(re.lastIndex), selfClosing: false };
      return;
    }
    yield { attrs, inner: xml.slice(re.lastIndex, c.index), selfClosing: false };
    re.lastIndex = c.index + c[0].length;
  }
}

/** Concatenated text of every <t> inside `xml`, skipping phonetic runs (<rPh>). */
export function textRuns(xml: string): string {
  const cleaned = xml.replace(/<(?:[\w.-]+:)?rPh(?=[\s>])[\s\S]*?<\/(?:[\w.-]+:)?rPh\s*>/g, "");
  let out = "";
  for (const t of elements(cleaned, "t")) out += decodeXmlEntities(t.inner);
  return out;
}

/** Excel escapes control chars as _xHHHH_ in shared strings. */
export function decodeOoxmlEscapes(text: string): string {
  if (text.indexOf("_x") < 0) return text;
  return text.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** "BC12" -> { row: 11, col: 54 } (0-based). Null when not a cell reference. */
export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** 0 -> "A", 25 -> "Z", 26 -> "AA". */
export function columnLetters(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
