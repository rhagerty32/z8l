import { Worker } from "node:worker_threads";
import type { AttachmentHashRow, MailChangeset } from "./mailDb.js";
import type { MailCache, Message } from "./types.js";
import type { MailDbWriterRequest, MailDbWriterResponse } from "./mailDbWriter.js";

type MailDbWriterBody = MailDbWriterRequest extends infer Request
  ? Request extends { id: number }
    ? Omit<Request, "id">
    : never
  : never;

type Pending = {
  resolve: () => void;
  reject: (error: Error) => void;
};

/**
 * Serial SQLite writer on a worker thread. The Electron main process keeps a
 * read connection; this host owns apply, thread spills, hashes, and clear.
 */
export class MailDbWriterHost {
  private worker: Worker | null = null;
  private nextID = 1;
  private readonly pending = new Map<number, Pending>();
  private closed = false;
  private applySeq = 0;
  readonly path: string;
  readonly threadID: number | null;

  constructor(filePath: string, worker?: Worker) {
    this.path = filePath;
    this.worker = worker ?? new Worker(new URL("./mailDbWriter.js", import.meta.url), { workerData: { path: filePath } });
    this.threadID = this.worker.threadId;
    this.worker.on("message", (message: MailDbWriterResponse) => this.settle(message));
    this.worker.on("error", (error) => this.failAll(error instanceof Error ? error : new Error(String(error))));
    this.worker.on("exit", (code) => {
      // A clean exit with writes still pending is still a lost write:
      // pending promises must settle, or persistence hangs forever.
      if (!this.closed) this.failAll(new Error(`mail writer exited (${code})`));
    });
  }

  apply(cache: MailCache): Promise<void> {
    return this.send({ type: "apply", cache, seq: ++this.applySeq });
  }

  /** Incremental write: only the changed rows cross to the worker. */
  applyChangeset(changeset: MailChangeset): Promise<void> {
    return this.send({ type: "applyChangeset", changeset, seq: ++this.applySeq });
  }

  writeThread(conversationID: string, messages: Message[]): Promise<void> {
    return this.send({ type: "writeThread", conversationID, messages });
  }

  putAttachmentHash(row: AttachmentHashRow): Promise<void> {
    return this.send({ type: "putAttachmentHash", row });
  }

  clear(): Promise<void> {
    return this.send({ type: "clear" });
  }

  /** Clear through the writer so its diff baseline resets with the rows. */
  clearSync(timeoutMs = 10_000): void {
    this.sendSync({ type: "clear" }, timeoutMs);
  }

  replaceActionPayloads(bucket: string, rows: unknown[]): Promise<void> {
    return this.send({ type: "replaceActionPayloads", bucket, rows });
  }

  replaceActionPayloadsSync(bucket: string, rows: unknown[], timeoutMs = 10_000): void {
    this.sendSync({ type: "replaceActionPayloads", bucket, rows }, timeoutMs);
  }

  flush(): Promise<void> {
    return this.send({ type: "flush" });
  }

  applySync(cache: MailCache, timeoutMs = 10_000): void {
    this.sendSync({ type: "apply", cache, seq: ++this.applySeq }, timeoutMs);
  }

  applyChangesetSync(changeset: MailChangeset, timeoutMs = 10_000): void {
    this.sendSync({ type: "applyChangeset", changeset, seq: ++this.applySeq }, timeoutMs);
  }

  /**
   * Block until the worker has written every queued change. The worker signals a
   * SharedArrayBuffer, so quit does not need the main-thread event loop.
   */
  flushSync(timeoutMs = 10_000): void {
    this.sendSync({ type: "flush" }, timeoutMs);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    try {
      await this.flush();
      await this.send({ type: "close" });
    } catch {
      /* still tear the worker down */
    }
    this.closed = true;
    const worker = this.worker;
    this.worker = null;
    if (worker) await worker.terminate();
  }

  closeSync(timeoutMs = 10_000): void {
    try {
      this.flushSync(timeoutMs);
    } catch {
      /* quit still proceeds */
    }
    this.closed = true;
    const worker = this.worker;
    this.worker = null;
    void worker?.terminate();
  }

  private send(request: MailDbWriterBody): Promise<void> {
    if (this.closed || !this.worker) return Promise.reject(new Error("mail writer is closed"));
    const id = this.nextID++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker!.postMessage({ ...request, id });
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /**
   * A sync request timed out: the worker may still apply it (and everything
   * queued ahead of it) later, overwriting the caller's fallback write on
   * the main connection with older state. Kill the worker so no queued
   * stale apply can land after the fallback. The host is unusable after
   * this; callers fall back to the main connection for good.
   */
  private breakWorker(): void {
    this.closed = true;
    const worker = this.worker;
    this.worker = null;
    this.failAll(new Error("mail writer timed out and was stopped"));
    void worker?.terminate();
  }

  private sendSync(request: MailDbWriterBody, timeoutMs: number): void {
    if (this.closed || !this.worker) throw new Error("mail writer is closed");
    const sab = new SharedArrayBuffer(4);
    const flag = new Int32Array(sab);
    const id = this.nextID++;
    this.worker.postMessage({ ...request, id, sab });
    const status = Atomics.wait(flag, 0, 0, timeoutMs);
    const value = Atomics.load(flag, 0);
    if (status === "timed-out" || value === 0) {
      this.breakWorker();
      throw new Error("mail writer flush timed out");
    }
    if (value === 2) throw new Error("mail writer flush failed");
  }

  private settle(message: MailDbWriterResponse): void {
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.ok) pending.resolve();
    else pending.reject(new Error(message.error));
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
