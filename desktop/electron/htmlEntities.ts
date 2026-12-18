/** Named entities we see in Gmail snippets and stripped HTML. */
const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ndash: "\u2013",
  mdash: "\u2014",
  copy: "\u00a9",
  middot: "\u00b7",
  zwnj: "\u200c",
  shy: "\u00ad",
};

/**
 * One-pass decode of common HTML entities in plain text.
 * Leaves already-decoded text alone; does not fully unescape double-encoded `&amp;#39;`.
 */
export function decodeHtmlEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (entity, body: string) => {
    const decoded = decodeEntityBody(body);
    return decoded ?? entity;
  });
}

function decodeEntityBody(body: string): string | null {
  if (body.startsWith("#")) {
    const hex = body[1] === "x" || body[1] === "X";
    const n = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
    if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return null;
    try {
      return String.fromCodePoint(n);
    } catch {
      return null;
    }
  }
  return NAMED[body.toLowerCase()] ?? null;
}
