import { CFB_SIG, SheetCorruptError, startsWith } from "./bytes.ts";

/**
 * Compound File Binary (OLE2) reader, enough to pull named streams out of .xls workbooks and to
 * recognise encrypted OOXML packages.
 */

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;

export function isCfb(bytes: Uint8Array): boolean {
  return startsWith(bytes, CFB_SIG);
}

export function readCfbStreams(bytes: Uint8Array): Map<string, Uint8Array> {
  if (!isCfb(bytes)) throw new SheetCorruptError("Not a compound file");
  if (bytes.length < 512) throw new SheetCorruptError("Truncated compound file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(0x1e, true);
  const miniShift = view.getUint16(0x20, true);
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  if (sectorSize < 128 || sectorSize > 65536 || miniSize < 16 || miniSize > sectorSize) throw new SheetCorruptError("Bad compound file header");
  const numFat = view.getUint32(0x2c, true);
  const dirStart = view.getUint32(0x30, true);
  const miniCutoff = view.getUint32(0x38, true);
  const miniFatStart = view.getUint32(0x3c, true);
  const difatStart = view.getUint32(0x44, true);

  const sectorOffset = (s: number) => (s + 1) * sectorSize;
  const sectorCount = Math.ceil((bytes.length - sectorSize) / sectorSize);
  const readSector = (s: number): Uint8Array => {
    const off = sectorOffset(s);
    if (s >= sectorCount || off >= bytes.length) throw new SheetCorruptError("Bad compound file sector");
    return bytes.subarray(off, Math.min(bytes.length, off + sectorSize));
  };

  // DIFAT -> FAT sector list
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = view.getUint32(0x4c + i * 4, true);
    if (s < FREESECT - 2) fatSectors.push(s);
  }
  let difat = difatStart;
  const seenDifat = new Set<number>();
  const perSector = sectorSize / 4;
  while (difat < FREESECT - 2 && !seenDifat.has(difat) && fatSectors.length < numFat + 1) {
    seenDifat.add(difat);
    const sec = readSector(difat);
    const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    for (let i = 0; i < perSector - 1; i++) {
      const s = dv.getUint32(i * 4, true);
      if (s < FREESECT - 2) fatSectors.push(s);
    }
    difat = dv.getUint32((perSector - 1) * 4, true);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const sec = readSector(s);
    const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    for (let i = 0; i < Math.floor(sec.byteLength / 4); i++) fat.push(dv.getUint32(i * 4, true));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    let s = start;
    while (s !== ENDOFCHAIN && s !== FREESECT && s < table.length + sectorCount) {
      if (seen.has(s)) throw new SheetCorruptError("Compound file loop");
      seen.add(s);
      out.push(s);
      if (s >= table.length) break;
      s = table[s];
    }
    return out;
  };
  const readChain = (start: number): Uint8Array => {
    const parts = chain(start, fat).map(readSector);
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.byteLength;
    }
    return out;
  };

  const dir = readChain(dirStart);
  const miniFatBytes = miniFatStart < FREESECT - 2 ? readChain(miniFatStart) : new Uint8Array(0);
  const miniFat: number[] = [];
  {
    const dv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    for (let i = 0; i < Math.floor(miniFatBytes.byteLength / 4); i++) miniFat.push(dv.getUint32(i * 4, true));
  }

  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  const dview = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  for (let p = 0; p + 128 <= dir.byteLength; p += 128) {
    const nameLen = dview.getUint16(p + 64, true);
    const name = nameLen >= 2 ? new TextDecoder("utf-16le").decode(dir.subarray(p, p + nameLen - 2)) : "";
    const type = dir[p + 66];
    const start = dview.getUint32(p + 116, true);
    let size = Number(dview.getBigUint64(p + 120, true));
    if (sectorSize === 512) size = dview.getUint32(p + 120, true);
    entries.push({ name, type, start, size });
  }
  const root = entries.find((e) => e.type === 5);
  const miniStream = root ? readChain(root.start).subarray(0, root.size) : new Uint8Array(0);

  const out = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (e.type !== 2) continue;
    let data: Uint8Array;
    if (e.size < miniCutoff) {
      const parts = chain(e.start, miniFat).map((s) => miniStream.subarray(s * miniSize, (s + 1) * miniSize));
      const total = parts.reduce((n, p) => n + p.byteLength, 0);
      data = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        data.set(p, off);
        off += p.byteLength;
      }
    } else {
      data = readChain(e.start);
    }
    out.set(e.name, data.subarray(0, e.size));
  }
  return out;
}
