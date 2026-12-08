import { parseSpreadsheet } from "./parse.ts";
import type { SheetParseResult } from "./model.ts";

/** Decode an attachment src (data: URL or blob URL) and parse it, in a worker when possible. */

export async function bytesFromSrc(src: string): Promise<Uint8Array> {
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    const meta = src.slice(5, comma);
    const payload = src.slice(comma + 1);
    if (/;base64/i.test(meta)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error("Could not read the file.");
  return new Uint8Array(await response.arrayBuffer());
}

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
type Pending = { resolve: (result: SheetParseResult) => void; bytes: Uint8Array; filename: string; mime: string | null };
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./sheetParse.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ id: number; result: SheetParseResult }>) => {
      const entry = pending.get(event.data.id);
      pending.delete(event.data.id);
      entry?.resolve(event.data.result);
    };
    worker.onerror = () => {
      // The worker script failed to load or crashed. Finish pending parses on the main thread,
      // and parse inline from now on.
      workerBroken = true;
      worker?.terminate();
      worker = null;
      const waiting = Array.from(pending.values());
      pending.clear();
      for (const entry of waiting) void parseSpreadsheet(entry.bytes, entry.filename, entry.mime).then(entry.resolve);
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

export async function parseSpreadsheetBytes(bytes: Uint8Array, filename: string, mime: string | null): Promise<SheetParseResult> {
  const w = getWorker();
  if (!w) return parseSpreadsheet(bytes, filename, mime);
  const id = nextId++;
  // Transfer a copy so the caller's buffer stays usable; keep the original for the inline fallback.
  const copy = bytes.slice();
  return new Promise((resolve) => {
    pending.set(id, { resolve, bytes, filename, mime });
    w.postMessage({ id, bytes: copy.buffer, filename, mime }, [copy.buffer]);
  });
}

/** Drop the worker when no preview is open, so it doesn't hold memory. */
export function releaseSheetWorker(): void {
  if (pending.size) return;
  worker?.terminate();
  worker = null;
}
