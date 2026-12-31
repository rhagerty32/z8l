export type HexToken = {
  key: string;
  section: string;
  value: string;
  valid: boolean;
  /** Offset of the value (the `#`) inside the JSON text. */
  start: number;
  /** Offset just past the value. */
  end: number;
  line: number;
  column: number;
};

export type Rgb = { r: number; g: number; b: number };
export type Hsv = { h: number; s: number; v: number };

/** Normalize `#RGB`, `RGB`, `#RRGGBB`, or `RRGGBB` to `#RRGGBB`, else null. */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toUpperCase()}`;
  return null;
}

export function hexToRgb(hex: string): Rgb | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const value = Number.parseInt(normalized.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const channel = (value: number) =>
    Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  const [rn, gn, bn] =
    hue < 60 ? [c, x, 0]
    : hue < 120 ? [x, c, 0]
    : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c]
    : hue < 300 ? [x, 0, c]
    : [c, 0, x];
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

export function hsvToHex(hsv: Hsv): string {
  return rgbToHex(hsvToRgb(hsv));
}

const SECTION_KEYS = new Set(["colors", "light", "dark"]);

/**
 * Every `"key": "#…"` pair in the JSON text, including partial hexes the
 * user is mid-way through typing (flagged `valid: false` so the editor can
 * underline them amber while the last valid preview holds).
 */
export function findHexTokens(text: string): HexToken[] {
  const tokens: HexToken[] = [];
  const pair = /"([^"\n]+)"\s*:\s*"([^"\n]*)"/g;
  let line = 0;
  let lineStart = 0;
  let scanned = 0;
  const advanceTo = (offset: number) => {
    while (scanned < offset) {
      if (text[scanned] === "\n") {
        line += 1;
        lineStart = scanned + 1;
      }
      scanned += 1;
    }
  };
  for (const match of text.matchAll(pair)) {
    const [whole, key, value] = match;
    const matchStart = match.index ?? 0;
    if (SECTION_KEYS.has(key)) continue;
    if (!value.startsWith("#")) continue;
    const valueStart = matchStart + whole.lastIndexOf(`"${value}"`) + 1;
    advanceTo(valueStart);
    tokens.push({
      key,
      section: sectionBefore(text, matchStart),
      value,
      valid: normalizeHex(value) !== null,
      start: valueStart,
      end: valueStart + value.length,
      line,
      column: valueStart - lineStart,
    });
  }
  return tokens;
}

function sectionBefore(text: string, offset: number): string {
  const head = text.slice(0, offset);
  let section = "colors";
  for (const match of head.matchAll(/"(colors|light|dark)"\s*:\s*\{/g)) {
    section = match[1];
  }
  return section;
}

/** Token whose value (or its surrounding quotes) contains `offset`. */
export function hexTokenAt(tokens: HexToken[], offset: number): HexToken | null {
  return tokens.find((token) => offset >= token.start - 1 && offset <= token.end + 1) ?? null;
}
