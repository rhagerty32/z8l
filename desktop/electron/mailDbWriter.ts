import { parentPort, workerData } from "node:worker_threads";
import { MailDatabase } from "./mailDb.js";
import type { MailCache, Message } from "./types.js";
import type { AttachmentHashRow, MailChangeset } from "./mailDb.js";

export type MailDbWriterRequest =
  | { id: number; type: "apply"; cache: MailCache; seq: number; sab?: SharedArrayBuffer }
  | { id: number; type: "applyChangeset"; changeset: MailChangeset; seq: number; sab?: SharedArrayBuffer }
  | { id: number; type: "writeThread"; conversationID: string; messages: Message[]; sab?: SharedArrayBuffer }
  | { id: number; type: "putAttachmentHash"; row: AttachmentHashRow; sab?: SharedArrayBuffer }
  | { id: number; type: "clear"; sab?: SharedArrayBuffer }
  | { id: number; type: "flush"; sab?: SharedArrayBuffer }
  | { id: number; type: "close"; sab?: SharedArrayBuffer }
  | { id: number; type: "replaceActionPayloads"; bucket: string; rows: unknown[]; sab?: SharedArrayBuffer };

export type MailDbWriterResponse = { id: number; ok: true } | { id: number; ok: false; error: string };

const port = parentPort;
if (!port) throw new Error("mailDbWriter must run as a worker_thread");
const workerPort = port;

const filePath = typeof workerData?.path === "string" ? workerData.path : "";
if (!filePath) throw new Error("mailDbWriter needs a database path");

const db = MailDatabase.open(filePath);
let lastApplySeq = 0;

function reply(message: MailDbWriterResponse, sab?: SharedArrayBuffer): void {
  if (sab) {
    const flag = new Int32Array(sab);
    Atomics.store(flag, 0, message.ok ? 1 : 2);
    Atomics.notify(flag, 0);
  }
  workerPort.postMessage(message);
}

workerPort.on("message", (raw: MailDbWriterRequest) => {
  const id = raw?.id ?? 0;
  try {
    if (raw.type === "apply" || raw.type === "applyChangeset") {
      // One sequence across full and incremental writes: a stale write of
      // either kind must never land after a newer one.
      if (raw.seq < lastApplySeq) {
        reply({ id, ok: true }, raw.sab);
        return;
      }
      lastApplySeq = raw.seq;
      if (raw.type === "apply") db.apply(raw.cache, { byValue: true });
      else db.applyChangeset(raw.changeset);
    }
    else if (raw.type === "writeThread") db.writeThread(raw.conversationID, raw.messages);
    else if (raw.type === "putAttachmentHash") db.putAttachmentHash(raw.row);
    else if (raw.type === "clear") db.clear();
    else if (raw.type === "replaceActionPayloads") db.replaceActionPayloads(raw.bucket, raw.rows ?? []);
    else if (raw.type === "flush") {
      /* The queue is serial. A flush is done when every earlier write has finished. */
    } else if (raw.type === "close") {
      db.close();
      reply({ id, ok: true }, raw.sab);
      workerPort.close();
      return;
    } else {
      throw new Error("unknown mail writer request");
    }
    reply({ id, ok: true }, raw.sab);
  } catch (error) {
    reply({ id, ok: false, error: error instanceof Error ? error.message : String(error) }, raw.sab);
  }
});
