import { SheetCorruptError, SheetPasswordError } from "./bytes.ts";

/**
 * Minimal ZIP reader for OOXML (.xlsx/.xlsm): reads the central directory, then inflates only the
 * parts asked for. Deflate uses the platform DecompressionStream, so no zip library is bundled.
 */

export type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
};

const EOCD_SIG = 0x06054b50;
const EOCD64_LOCATOR_SIG = 0x07064b50;
const EOCD64_SIG = 0x06064b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

export class ZipArchive {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  readonly entries = new Map<string, ZipEntry>();

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.readCentralDirectory();
  }

  private findEocd(): number {
    const min = Math.max(0, this.bytes.length - 22 - 0xffff);
    for (let p = this.bytes.length - 22; p >= min; p--) {
      if (this.view.getUint32(p, true) === EOCD_SIG) return p;
    }
    throw new SheetCorruptError("Not a zip file");
  }

  private readCentralDirectory(): void {
    const eocd = this.findEocd();
    let count = this.view.getUint16(eocd + 10, true);
    let cdOffset = this.view.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOffset === 0xffffffff) {
      // ZIP64: the locator sits right before the EOCD.
      const loc = eocd - 20;
      if (loc >= 0 && this.view.getUint32(loc, true) === EOCD64_LOCATOR_SIG) {
        const eocd64 = Number(this.view.getBigUint64(loc + 8, true));
        if (eocd64 + 56 <= this.bytes.length && this.view.getUint32(eocd64, true) === EOCD64_SIG) {
          count = Number(this.view.getBigUint64(eocd64 + 32, true));
          cdOffset = Number(this.view.getBigUint64(eocd64 + 48, true));
        }
      }
    }
    let p = cdOffset;
    const decoder = new TextDecoder("utf-8");
    for (let i = 0; i < count; i++) {
      if (p + 46 > this.bytes.length || this.view.getUint32(p, true) !== CD_SIG) throw new SheetCorruptError("Bad zip directory");
      const flags = this.view.getUint16(p + 8, true);
      const method = this.view.getUint16(p + 10, true);
      let compressedSize = this.view.getUint32(p + 20, true);
      let size = this.view.getUint32(p + 24, true);
      const nameLen = this.view.getUint16(p + 28, true);
      const extraLen = this.view.getUint16(p + 30, true);
      const commentLen = this.view.getUint16(p + 32, true);
      let localOffset = this.view.getUint32(p + 42, true);
      const name = decoder.decode(this.bytes.subarray(p + 46, p + 46 + nameLen));
      // ZIP64 extra field
      let e = p + 46 + nameLen;
      const extraEnd = e + extraLen;
      while (e + 4 <= extraEnd) {
        const id = this.view.getUint16(e, true);
        const len = this.view.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (size === 0xffffffff && q + 8 <= e + 4 + len) { size = Number(this.view.getBigUint64(q, true)); q += 8; }
          if (compressedSize === 0xffffffff && q + 8 <= e + 4 + len) { compressedSize = Number(this.view.getBigUint64(q, true)); q += 8; }
          if (localOffset === 0xffffffff && q + 8 <= e + 4 + len) { localOffset = Number(this.view.getBigUint64(q, true)); q += 8; }
        }
        e += 4 + len;
      }
      this.entries.set(name.replace(/\\/g, "/"), { name, method, flags, compressedSize, size, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** Find an entry case-insensitively when the exact name is missing (some writers vary case). */
  find(name: string): ZipEntry | null {
    const exact = this.entries.get(name);
    if (exact) return exact;
    const lower = name.toLowerCase();
    for (const [key, entry] of this.entries) if (key.toLowerCase() === lower) return entry;
    return null;
  }

  async read(name: string): Promise<Uint8Array | null> {
    const entry = this.find(name);
    if (!entry) return null;
    if (entry.flags & 0x1) throw new SheetPasswordError("Encrypted zip entry");
    const p = entry.localOffset;
    if (p + 30 > this.bytes.length || this.view.getUint32(p, true) !== LOCAL_SIG) throw new SheetCorruptError("Bad zip entry");
    const nameLen = this.view.getUint16(p + 26, true);
    const extraLen = this.view.getUint16(p + 28, true);
    const start = p + 30 + nameLen + extraLen;
    const data = this.bytes.subarray(start, start + entry.compressedSize);
    if (data.length < entry.compressedSize) throw new SheetCorruptError("Truncated zip entry");
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new SheetCorruptError(`Unsupported zip compression ${entry.method}`);
    try {
      const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      throw new SheetCorruptError("Damaged zip entry");
    }
  }

  async readText(name: string): Promise<string | null> {
    const bytes = await this.read(name);
    if (!bytes) return null;
    let text = new TextDecoder("utf-8").decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  }
}
