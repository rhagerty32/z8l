import { decodeLatin1, decodeUtf16, SheetCorruptError, SheetPasswordError } from "./bytes.ts";
import { readCfbStreams } from "./cfb.ts";
import { finishSheet, setCell, type SheetData, type SheetRows } from "./model.ts";
import { BUILTIN_FORMATS, formatNumber } from "./numfmt.ts";

/**
 * Read Excel 97-2003 .xls (BIFF8 in a compound file) into display-ready sheets: shared strings
 * (including CONTINUE splits), numbers, RK values, cached formula results, booleans, errors,
 * and number formats. BIFF5 (Excel 5/95) sheets are read for plain values too.
 */

type Record_ = { id: number; start: number; data: Uint8Array };

const REC = {
  FORMULA: 0x0006,
  EOF: 0x000a,
  DATEMODE: 0x0022,
  FILEPASS: 0x002f,
  CONTINUE: 0x003c,
  BOUNDSHEET: 0x0085,
  MULRK: 0x00bd,
  MULBLANK: 0x00be,
  STRING: 0x0207,
  BOF: 0x0809,
  LABEL: 0x0204,
  NUMBER: 0x0203,
  RK: 0x027e,
  LABELSST: 0x00fd,
  BLANK: 0x0201,
  BOOLERR: 0x0205,
  SST: 0x00fc,
  FORMAT: 0x041e,
  XF: 0x00e0,
};

function records(stream: Uint8Array): Record_[] {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const out: Record_[] = [];
  let p = 0;
  while (p + 4 <= stream.length) {
    const id = view.getUint16(p, true);
    const len = view.getUint16(p + 2, true);
    if (p + 4 + len > stream.length) break;
    out.push({ id, start: p, data: stream.subarray(p + 4, p + 4 + len) });
    p += 4 + len;
  }
  return out;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const f64 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);

/**
 * Cursor over an SST record and its CONTINUE records. When a string's characters are split across
 * a CONTINUE boundary, the continuation starts with a new flags byte that sets the encoding.
 */
class SstCursor {
  private readonly parts: Uint8Array[];
  private part = 0;
  private pos = 0;

  constructor(parts: Uint8Array[]) {
    this.parts = parts;
  }

  private get current(): Uint8Array {
    return this.parts[this.part] ?? new Uint8Array(0);
  }

  private advancePart(): boolean {
    if (this.part + 1 >= this.parts.length) return false;
    this.part++;
    this.pos = 0;
    return true;
  }

  get atEnd(): boolean {
    let part = this.part;
    let pos = this.pos;
    while (part < this.parts.length) {
      if (pos < this.parts[part].length) return false;
      part++;
      pos = 0;
    }
    return true;
  }

  u8(): number {
    while (this.pos >= this.current.length) if (!this.advancePart()) throw new SheetCorruptError("SST truncated");
    return this.current[this.pos++];
  }

  u16(): number {
    const lo = this.u8();
    const hi = this.u8();
    return lo | (hi << 8);
  }

  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }

  skip(n: number): void {
    for (let i = 0; i < n; i++) this.u8();
  }

  /** Read `cch` characters; `wide` is the current encoding, updated when a CONTINUE boundary is crossed mid-string. */
  chars(cch: number, wide: boolean): string {
    let out = "";
    let left = cch;
    while (left > 0) {
      if (this.pos >= this.current.length) {
        if (!this.advancePart()) throw new SheetCorruptError("SST truncated");
        wide = (this.u8() & 0x01) !== 0;
        continue;
      }
      const availBytes = this.current.length - this.pos;
      const availChars = wide ? Math.floor(availBytes / 2) : availBytes;
      if (availChars === 0) {
        // Odd leftover byte at a boundary: skip it.
        this.pos = this.current.length;
        continue;
      }
      const take = Math.min(left, availChars);
      const slice = this.current.subarray(this.pos, this.pos + take * (wide ? 2 : 1));
      out += wide ? decodeUtf16(slice) : decodeLatin1(slice);
      this.pos += take * (wide ? 2 : 1);
      left -= take;
    }
    return out;
  }
}

function readSst(parts: Uint8Array[]): string[] {
  const cur = new SstCursor(parts);
  cur.u32(); // total references
  const unique = cur.u32();
  const out: string[] = [];
  for (let i = 0; i < unique; i++) {
    if (cur.atEnd) break;
    const cch = cur.u16();
    const flags = cur.u8();
    const wide = (flags & 0x01) !== 0;
    const rich = (flags & 0x08) !== 0;
    const ext = (flags & 0x04) !== 0;
    const runs = rich ? cur.u16() : 0;
    const extSize = ext ? cur.u32() : 0;
    out.push(cur.chars(cch, wide));
    if (runs) cur.skip(runs * 4);
    if (extSize) cur.skip(extSize);
  }
  return out;
}

/** Short XLUnicodeString: 1-byte length. */
function shortString(b: Uint8Array, o: number): string {
  const cch = b[o];
  const flags = b[o + 1];
  const wide = (flags & 0x01) !== 0;
  const data = b.subarray(o + 2, o + 2 + cch * (wide ? 2 : 1));
  return wide ? decodeUtf16(data) : decodeLatin1(data);
}

/** XLUnicodeString: 2-byte length (LABEL records in BIFF8). */
function unicodeString(b: Uint8Array, o: number): string {
  const cch = u16(b, o);
  const flags = b[o + 2];
  const wide = (flags & 0x01) !== 0;
  const data = b.subarray(o + 3, o + 3 + cch * (wide ? 2 : 1));
  return wide ? decodeUtf16(data) : decodeLatin1(data);
}

function rkValue(rk: number): number {
  let value: number;
  if (rk & 0x02) {
    value = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setUint32(4, rk & 0xfffffffc, true);
    value = new DataView(buf).getFloat64(0, true);
  }
  return rk & 0x01 ? value / 100 : value;
}

const ERRORS: Record<number, string> = {
  0x00: "#NULL!",
  0x07: "#DIV/0!",
  0x0f: "#VALUE!",
  0x17: "#REF!",
  0x1d: "#NAME?",
  0x24: "#NUM!",
  0x2a: "#N/A",
  0x2b: "#GETTING_DATA",
};

type Xf = { format: string | undefined };

export function parseXls(bytes: Uint8Array): SheetData[] {
  const streams = readCfbStreams(bytes);
  if (streams.has("EncryptedPackage")) throw new SheetPasswordError("Encrypted OOXML");
  const stream = streams.get("Workbook") ?? streams.get("Book");
  if (!stream) throw new SheetCorruptError("No workbook stream");
  const recs = records(stream);
  if (!recs.length || recs[0].id !== REC.BOF) throw new SheetCorruptError("Not a BIFF workbook");
  const biffVersion = u16(recs[0].data, 0);
  const biff8 = biffVersion >= 0x0600;

  let date1904 = false;
  let sst: string[] = [];
  const formatCodes = new Map<number, string>();
  const xfs: Xf[] = [];
  const bound: { offset: number; name: string; hidden: number; type: number }[] = [];

  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.id === REC.EOF) break; // end of globals
    switch (r.id) {
      case REC.FILEPASS:
        throw new SheetPasswordError("Password-protected");
      case REC.DATEMODE:
        date1904 = u16(r.data, 0) === 1;
        break;
      case REC.SST: {
        const parts = [r.data];
        while (i + 1 < recs.length && recs[i + 1].id === REC.CONTINUE) parts.push(recs[++i].data);
        sst = readSst(parts);
        break;
      }
      case REC.FORMAT: {
        const id = u16(r.data, 0);
        const code = biff8 ? unicodeString(r.data, 2) : decodeLatin1(r.data.subarray(3, 3 + r.data[2]));
        formatCodes.set(id, code);
        break;
      }
      case REC.XF: {
        const fmtId = u16(r.data, 2);
        xfs.push({ format: formatCodes.get(fmtId) ?? BUILTIN_FORMATS[fmtId] });
        break;
      }
      case REC.BOUNDSHEET: {
        const offset = u32(r.data, 0);
        const hidden = r.data[4];
        const type = r.data[5];
        const name = biff8 ? shortString(r.data, 6) : decodeLatin1(r.data.subarray(7, 7 + r.data[6]));
        bound.push({ offset, name, hidden, type });
        break;
      }
      default:
        break;
    }
  }

  const byOffset = new Map<number, number>();
  recs.forEach((r, i) => byOffset.set(r.start, i));

  const sheets: SheetData[] = [];
  for (const b of bound) {
    if (b.type !== 0) continue; // charts, macro sheets, VB modules
    const startIdx = byOffset.get(b.offset);
    if (startIdx === undefined) continue;
    sheets.push(parseSheet(recs, startIdx, b.name, sst, xfs, date1904, biff8));
  }
  if (!sheets.length && !bound.length) throw new SheetCorruptError("No sheets");
  return sheets;
}

function parseSheet(
  recs: Record_[],
  startIdx: number,
  name: string,
  sst: string[],
  xfs: Xf[],
  date1904: boolean,
  biff8: boolean,
): SheetData {
  const rows: SheetRows = new Map();
  let maxRow = -1;
  let maxCol = -1;
  const put = (row: number, col: number, text: string, numeric = false) => {
    if (text === "") return;
    setCell(rows, row, col, numeric ? { t: text, n: 1 } : { t: text });
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
  };
  const fmt = (xf: number) => xfs[xf]?.format;
  const num = (value: number, xf: number) => formatNumber(value, fmt(xf), { date1904 });

  for (let i = startIdx + 1; i < recs.length; i++) {
    const r = recs[i];
    const d = r.data;
    if (r.id === REC.EOF) break;
    switch (r.id) {
      case REC.LABELSST: {
        const idx = u32(d, 6);
        put(u16(d, 0), u16(d, 2), sst[idx] ?? "");
        break;
      }
      case REC.LABEL: {
        const text = biff8 ? unicodeString(d, 6) : decodeLatin1(d.subarray(8, 8 + u16(d, 6)));
        put(u16(d, 0), u16(d, 2), text);
        break;
      }
      case REC.NUMBER: {
        put(u16(d, 0), u16(d, 2), num(f64(d, 6), u16(d, 4)), true);
        break;
      }
      case REC.RK: {
        put(u16(d, 0), u16(d, 2), num(rkValue(u32(d, 6)), u16(d, 4)), true);
        break;
      }
      case REC.MULRK: {
        const row = u16(d, 0);
        const first = u16(d, 2);
        const count = Math.floor((d.length - 6) / 6);
        for (let k = 0; k < count; k++) {
          const o = 4 + k * 6;
          put(row, first + k, num(rkValue(u32(d, o + 2)), u16(d, o)), true);
        }
        break;
      }
      case REC.FORMULA: {
        const row = u16(d, 0);
        const col = u16(d, 2);
        const xf = u16(d, 4);
        if (d[12] === 0xff && d[13] === 0xff) {
          const kind = d[6];
          if (kind === 0) {
            // String result follows in a STRING record.
            let j = i + 1;
            while (j < recs.length && recs[j].id !== REC.STRING && recs[j].id !== REC.EOF) j++;
            if (j < recs.length && recs[j].id === REC.STRING) {
              const s = recs[j].data;
              put(row, col, biff8 ? unicodeString(s, 0) : decodeLatin1(s.subarray(2, 2 + s[0])));
            }
          } else if (kind === 1) {
            put(row, col, d[8] ? "TRUE" : "FALSE");
          } else if (kind === 2) {
            put(row, col, ERRORS[d[8]] ?? "#VALUE!");
          }
        } else {
          put(row, col, num(f64(d, 6), xf), true);
        }
        break;
      }
      case REC.BOOLERR: {
        const isError = d[7] === 1;
        put(u16(d, 0), u16(d, 2), isError ? (ERRORS[d[6]] ?? "#VALUE!") : d[6] ? "TRUE" : "FALSE");
        break;
      }
      default:
        break;
    }
  }
  return finishSheet(name, rows, maxRow, maxCol, true);
}
