/**
 * Display formatting for spreadsheet numbers: a practical subset of Excel format codes
 * (General, decimals, thousands separators, percent, currency, scientific, dates and times,
 * positive/negative/zero sections, quoted literals). Unknown codes fall back to General.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const BUILTIN_FORMATS: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: "$#,##0_);($#,##0)",
  6: "$#,##0_);[Red]($#,##0)",
  7: "$#,##0.00_);($#,##0.00)",
  8: "$#,##0.00_);[Red]($#,##0.00)",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "m/d/yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

type Token =
  | { kind: "lit"; text: string }
  | { kind: "digit"; ch: "0" | "#" | "?" }
  | { kind: "dot" }
  | { kind: "comma" }
  | { kind: "percent" }
  | { kind: "exp"; plus: boolean }
  | { kind: "date"; code: string }
  | { kind: "elapsed"; unit: "h" | "m" | "s" }
  | { kind: "ampm" }
  | { kind: "text" };

type Section = { tokens: Token[]; isDate: boolean; hasText: boolean };

const cache = new Map<string, Section[]>();

function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const lit = (text: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === "lit") last.text += text;
    else tokens.push({ kind: "lit", text });
  };
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      lit(end < 0 ? code.slice(i + 1) : code.slice(i + 1, end));
      i = end < 0 ? code.length : end + 1;
      continue;
    }
    if (ch === "\\") {
      if (i + 1 < code.length) lit(code[i + 1]);
      i += 2;
      continue;
    }
    if (ch === "_" || ch === "*") {
      // _x pads to the width of x, *x repeats x. Skip the pad; keep a space for "_" so accounting formats stay readable.
      if (ch === "_" && i + 1 < code.length) lit(" ");
      i += 2;
      continue;
    }
    if (ch === "[") {
      const end = code.indexOf("]", i + 1);
      const body = end < 0 ? code.slice(i + 1) : code.slice(i + 1, end);
      i = end < 0 ? code.length : end + 1;
      const lower = body.toLowerCase();
      if (/^[hms]+$/.test(lower)) {
        tokens.push({ kind: "elapsed", unit: lower[0] as "h" | "m" | "s" });
      } else if (body.startsWith("$")) {
        // [$€-407] currency with locale
        const symbol = body.slice(1).split("-")[0];
        if (symbol) lit(symbol);
      }
      // colours [Red], conditions [>100] and locales are ignored
      continue;
    }
    const rest = code.slice(i);
    const ampm = /^(AM\/PM|A\/P)/i.exec(rest);
    if (ampm) {
      tokens.push({ kind: "ampm" });
      i += ampm[0].length;
      continue;
    }
    if (ch === "0" || ch === "#" || ch === "?") {
      tokens.push({ kind: "digit", ch });
      i++;
      continue;
    }
    if (ch === ".") {
      tokens.push({ kind: "dot" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i++;
      continue;
    }
    if (ch === "%") {
      tokens.push({ kind: "percent" });
      i++;
      continue;
    }
    if ((ch === "E" || ch === "e") && (code[i + 1] === "+" || code[i + 1] === "-")) {
      tokens.push({ kind: "exp", plus: code[i + 1] === "+" });
      i += 2;
      continue;
    }
    if (ch === "@") {
      tokens.push({ kind: "text" });
      i++;
      continue;
    }
    const date = /^(y+|m+|d+|h+|s+)/i.exec(rest);
    if (date && /[ymdhs]/i.test(ch)) {
      tokens.push({ kind: "date", code: date[0].toLowerCase() });
      i += date[0].length;
      continue;
    }
    lit(ch);
    i++;
  }
  return tokens;
}

function splitSections(code: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') inQuote = !inQuote;
    if (ch === "\\" && !inQuote) {
      cur += ch + (code[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === ";" && !inQuote) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function sectionsOf(code: string): Section[] {
  let sections = cache.get(code);
  if (sections) return sections;
  sections = splitSections(code).map((part) => {
    const tokens = tokenize(part);
    const isDate = tokens.some((t) => t.kind === "date" || t.kind === "elapsed" || t.kind === "ampm");
    const hasText = tokens.some((t) => t.kind === "text");
    return { tokens, isDate, hasText };
  });
  cache.set(code, sections);
  return sections;
}

export function isDateFormat(code: string | undefined): boolean {
  if (!code) return false;
  return sectionsOf(code)[0]?.isDate ?? false;
}

/** Excel serial -> UTC date parts. Handles the 1900 leap-year bug and the 1904 system. */
export function serialToDate(serial: number, date1904: boolean): { y: number; m: number; d: number; hh: number; mm: number; ss: number; dow: number } {
  let days = Math.floor(serial);
  let frac = serial - days;
  // Round to the nearest second to avoid 13:04:59 for 13:05.
  let secs = Math.round(frac * 86400);
  if (secs >= 86400) {
    secs -= 86400;
    days += 1;
  }
  let epochDays: number;
  if (date1904) epochDays = Date.UTC(1904, 0, 1) / 86400000 + days;
  else if (days < 60) epochDays = Date.UTC(1899, 11, 31) / 86400000 + days;
  else epochDays = Date.UTC(1899, 11, 30) / 86400000 + days;
  const date = new Date(epochDays * 86400000);
  return {
    y: date.getUTCFullYear(),
    m: date.getUTCMonth() + 1,
    d: date.getUTCDate(),
    hh: Math.floor(secs / 3600),
    mm: Math.floor((secs % 3600) / 60),
    ss: secs % 60,
    dow: date.getUTCDay(),
  };
}

const pad = (n: number | string, width: number) => String(n).padStart(width, "0");

function formatDate(section: Section, serial: number, date1904: boolean): string {
  const parts = serialToDate(serial, date1904);
  const tokens = section.tokens;
  const hasAmPm = tokens.some((t) => t.kind === "ampm");
  // Resolve m: month or minute. m is minutes when next to h/s or after ':' .
  const isTimeNeighbour = (t: Token | undefined) =>
    t !== undefined && ((t.kind === "date" && /^[hs]/.test(t.code)) || t.kind === "elapsed" || (t.kind === "lit" && t.text.trim() === ":"));
  const nonLit = (from: number, step: number): Token | undefined => {
    for (let j = from + step; j >= 0 && j < tokens.length; j += step) {
      const t = tokens[j];
      if (t.kind === "lit" && t.text.trim() === "") continue;
      return t;
    }
    return undefined;
  };
  let out = "";
  let hour12 = parts.hh;
  let ampm = parts.hh < 12 ? "AM" : "PM";
  if (hasAmPm) {
    hour12 = parts.hh % 12;
    if (hour12 === 0) hour12 = 12;
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    switch (t.kind) {
      case "lit":
        out += t.text;
        break;
      case "ampm":
        out += ampm;
        break;
      case "elapsed": {
        const total = serial * (t.unit === "h" ? 24 : t.unit === "m" ? 1440 : 86400);
        out += String(Math.floor(total + 1e-9));
        break;
      }
      case "date": {
        const c = t.code;
        if (c[0] === "y") out += c.length <= 2 ? pad(parts.y % 100, 2) : String(parts.y);
        else if (c[0] === "d") {
          if (c.length <= 2) out += c.length === 1 ? String(parts.d) : pad(parts.d, 2);
          else if (c.length === 3) out += DAYS[parts.dow];
          else out += DAYS_LONG[parts.dow];
        } else if (c[0] === "h") out += c.length === 1 ? String(hour12) : pad(hour12, 2);
        else if (c[0] === "s") out += c.length === 1 ? String(parts.ss) : pad(parts.ss, 2);
        else if (c[0] === "m") {
          const prev = nonLit(i, -1);
          const next = nonLit(i, 1);
          const minute = isTimeNeighbour(prev) || isTimeNeighbour(next);
          if (minute) out += c.length === 1 ? String(parts.mm) : pad(parts.mm, 2);
          else if (c.length <= 2) out += c.length === 1 ? String(parts.m) : pad(parts.m, 2);
          else if (c.length === 3) out += MONTHS[parts.m - 1];
          else if (c.length === 4) out += MONTHS_LONG[parts.m - 1];
          else out += MONTHS[parts.m - 1][0];
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Significant-digit General format, similar to Excel's 10-11 digits. */
export function formatGeneral(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) {
    return value.toExponential(5).replace(/\.?0+e/, "e").replace("e+", "E+").replace("e-", "E-");
  }
  let s = value.toPrecision(10);
  const small = /^(-?)(\d)(?:\.(\d+))?e-(\d+)$/.exec(s);
  if (small) {
    // 1e-7 -> 0.0000001 (Excel's General shows small decimals in full down to about 1e-9).
    const digits = small[2] + (small[3] ?? "");
    return `${small[1]}0.${"0".repeat(Number(small[4]) - 1)}${digits}`.replace(/0+$/, "");
  }
  if (s.includes("e")) return s.replace("e+", "E+").replace("e-", "E-");
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

function formatNumberSection(section: Section, value: number, negativeLiteral: boolean): string {
  const tokens = section.tokens;
  let percent = 0;
  let exp = false;
  let expPlus = true;
  // digit slots
  let intSlots: ("0" | "#" | "?")[] = [];
  let fracSlots: ("0" | "#" | "?")[] = [];
  let expSlots = 0;
  let seenDot = false;
  let seenExp = false;
  let grouping = false;
  let trailingCommas = 0;
  tokens.forEach((t, i) => {
    if (t.kind === "percent") percent++;
    if (t.kind === "exp") {
      exp = true;
      expPlus = t.plus;
      seenExp = true;
    }
    if (t.kind === "dot") seenDot = true;
    if (t.kind === "comma") {
      // A comma right after a digit placeholder scales by 1000; a comma between placeholders groups thousands.
      const prev = tokens[i - 1];
      if (prev && (prev.kind === "digit" || prev.kind === "comma")) {
        const next = tokens[i + 1];
        if (next && next.kind === "digit") grouping = true;
        else trailingCommas++;
      }
    }
    if (t.kind === "digit") {
      if (seenExp) expSlots++;
      else if (seenDot) fracSlots.push(t.ch);
      else intSlots.push(t.ch);
    }
  });
  void expSlots;
  let v = Math.abs(value);
  v *= Math.pow(100, percent);
  v /= Math.pow(1000, trailingCommas);

  let intText = "";
  let fracText = "";
  let expText = "";
  if (exp) {
    let e = v === 0 ? 0 : Math.floor(Math.log10(v));
    const intWidth = Math.max(1, intSlots.length);
    // Engineering-style: adjust exponent to a multiple of the integer slot count.
    if (intWidth > 1) e = Math.floor(e / intWidth) * intWidth;
    let mant = v / Math.pow(10, e);
    const fixed = mant.toFixed(fracSlots.length);
    const [mi, mf = ""] = fixed.split(".");
    intText = pad(mi, intSlots.filter((s) => s === "0").length);
    if (mi === "0" && intSlots.every((s) => s !== "0") && v === 0) intText = "0";
    fracText = mf;
    const absE = Math.abs(e);
    const eDigits = String(absE);
    expText = "E" + (e < 0 ? "-" : expPlus ? "+" : "") + pad(eDigits, Math.max(expSlotsOf(tokens), 1));
  } else {
    const fixed = v.toFixed(fracSlots.length);
    const [ip, fp = ""] = fixed.split(".");
    intText = ip;
    fracText = fp;
  }

  // Integer slots: minimum zeros.
  const minInt = intSlots.filter((s) => s === "0").length;
  if (intText.replace("-", "").length < minInt) intText = pad(Number(intText), minInt);
  if (intText === "0" && minInt === 0 && intSlots.length > 0 && fracSlots.length > 0 && Number(intText) === 0) {
    // "#.##" of 0.5 -> ".5"
    intText = "";
  } else if (intText === "" && intSlots.some((s) => s === "0")) intText = "0";
  if (grouping && intText) intText = groupThousands(intText);

  // Fraction: drop optional trailing zeros for # and ?
  let frac = fracText;
  for (let i = fracSlots.length - 1; i >= 0; i--) {
    if (fracSlots[i] === "0") break;
    if (frac[i] === "0") frac = frac.slice(0, i) + frac.slice(i + 1);
    else break;
  }

  let out = "";
  let emittedNumber = false;
  let emittedDot = false;
  let emittedExp = false;
  const emitNumber = () => {
    if (emittedNumber) return;
    emittedNumber = true;
    out += intText;
    if (frac.length) out += "." + frac;
  };
  for (const t of tokens) {
    switch (t.kind) {
      case "digit":
      case "comma":
        emitNumber();
        break;
      case "dot":
        if (!emittedNumber) emitNumber();
        emittedDot = true;
        break;
      case "exp":
        if (!emittedExp) {
          emitNumber();
          out += expText;
          emittedExp = true;
        }
        break;
      case "percent":
        emitNumber();
        out += "%";
        break;
      case "lit":
        out += t.text;
        break;
      default:
        break;
    }
  }
  if (!emittedNumber && (intSlots.length || fracSlots.length)) emitNumber();
  void emittedDot;
  if (negativeLiteral) {
    // Put the minus before the first digit/currency that belongs to the number.
    const idx = out.search(/[\d.]/);
    if (idx >= 0) {
      // if a currency literal precedes digits with a space (" $" ) put sign first
      const prefix = out.slice(0, idx);
      if (/^\s*[$€£¥]?\s*$/.test(prefix)) out = "-" + out;
      else out = out.slice(0, idx) + "-" + out.slice(idx);
    } else out = "-" + out;
  }
  return out;
}

function expSlotsOf(tokens: Token[]): number {
  let seen = false;
  let n = 0;
  for (const t of tokens) {
    if (t.kind === "exp") seen = true;
    else if (seen && t.kind === "digit") n++;
  }
  return n;
}

export type FormatOptions = { date1904?: boolean };

/** Format a numeric cell with an Excel format code. */
export function formatNumber(value: number, code: string | undefined, options: FormatOptions = {}): string {
  if (!Number.isFinite(value)) return String(value);
  const fmt = (code ?? "General").trim();
  if (!fmt || /^general$/i.test(fmt)) return formatGeneral(value);
  const sections = sectionsOf(fmt);
  let section: Section;
  let negativeLiteral = false;
  if (value >= 0) section = sections[0];
  else if (value < 0) {
    section = sections[1] ?? sections[0];
    negativeLiteral = sections.length < 2;
  } else section = sections[2] ?? sections[0];

  if (section.isDate) {
    if (value < 0 || value > 2958465) return formatGeneral(value);
    return formatDate(section, value, options.date1904 ?? false);
  }
  const hasDigits = section.tokens.some((t) => t.kind === "digit");
  if (!hasDigits) {
    // Literal-only section, e.g. "-" for zero.
    const text = section.tokens.map((t) => (t.kind === "lit" ? t.text : "")).join("");
    return text || formatGeneral(value);
  }
  const addMinus = value < 0 && negativeLiteral;
  // Negative sections written with parentheses or their own sign don't need a leading minus.
  return formatNumberSection(section, value, addMinus);
}
