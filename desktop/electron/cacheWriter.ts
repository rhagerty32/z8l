import fs from "node:fs";

/** Filesystem and timer edges for the cache writer, injectable for tests. */
export type CacheWriterIO = {
  writeFile(path: string, data: string): Promise<void>;
  writeFileSync(path: string, data: string): void;
  rename(from: string, to: string): Promise<void>;
  renameSync(from: string, to: string): void;
  unlink(path: string): Promise<void>;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  now(): number;
};

export const nodeCacheWriterIO: CacheWriterIO = {
  writeFile: (p, d) => fs.promises.writeFile(p, d, { mode: 0o600 }),
  writeFileSync: (p, d) => fs.writeFileSync(p, d, { mode: 0o600 }),
  rename: (a, b) => fs.promises.rename(a, b),
  renameSync: (a, b) => fs.renameSync(a, b),
  unlink: (p) => fs.promises.unlink(p).catch(() => undefined),
  setTimer: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export type CacheWriterOptions<T> = {
  path: () => string;
  serialize: (value: T) => string;
  /** Quiet time after the last change before the file is written. */
  delayMs?: number;
  /** A burst of changes never delays a write longer than this. */
  maxWaitMs?: number;
  io?: CacheWriterIO;
  onError?: (error: unknown) => void;
};

/**
 * Debounced, atomic cache writes. `schedule` only remembers the newest value; the
 * file is serialized once per burst and written as temp file plus rename, so a crash
 * can never leave a half-written cache. `flushSync` is for quit and sign-out.
 *
 * Later this is the seam to swap for SQLite in a utility process (see docs note in
 * mailStore.ts); callers only see schedule, flush and flushSync.
 */
export function createCacheWriter<T>(options: CacheWriterOptions<T>) {
  const io = options.io ?? nodeCacheWriterIO;
  const delayMs = options.delayMs ?? 1500;
  const maxWaitMs = options.maxWaitMs ?? 10_000;
  let latest: T | undefined;
  let dirty = false;
  let timer: unknown = null;
  let firstDirtyAt = 0;
  let seq = 0;
  let renamedSeq = 0;
  let inflight: Promise<void> = Promise.resolve();
  const stats = { scheduled: 0, writes: 0, skippedStale: 0 };

  function clearTimer() {
    if (timer !== null) io.clearTimer(timer);
    timer = null;
  }

  function arm() {
    clearTimer();
    const waited = io.now() - firstDirtyAt;
    const wait = Math.max(0, Math.min(delayMs, maxWaitMs - waited));
    timer = io.setTimer(() => {
      timer = null;
      void flush();
    }, wait);
  }

  async function writeOnce(): Promise<void> {
    if (!dirty) return;
    const value = latest as T;
    dirty = false;
    const mySeq = ++seq;
    const target = options.path();
    const tmp = `${target}.tmp-${mySeq}`;
    try {
      const data = options.serialize(value);
      await io.writeFile(tmp, data);
      if (mySeq < renamedSeq) {
        stats.skippedStale += 1;
        await io.unlink(tmp);
        return;
      }
      await io.rename(tmp, target);
      renamedSeq = mySeq;
      stats.writes += 1;
    } catch (error) {
      dirty = true;
      void io.unlink(tmp);
      options.onError?.(error);
    }
  }

  function flush(): Promise<void> {
    clearTimer();
    inflight = inflight.then(writeOnce, writeOnce);
    return inflight;
  }

  return {
    schedule(value: T): void {
      latest = value;
      stats.scheduled += 1;
      if (!dirty) firstDirtyAt = io.now();
      dirty = true;
      arm();
    },
    flush,
    /** Write the newest value right now, on this thread. */
    flushSync(): void {
      clearTimer();
      if (!dirty) return;
      const value = latest as T;
      dirty = false;
      const mySeq = ++seq;
      const target = options.path();
      const tmp = `${target}.tmp-${mySeq}`;
      try {
        io.writeFileSync(tmp, options.serialize(value));
        io.renameSync(tmp, target);
        renamedSeq = mySeq;
        stats.writes += 1;
      } catch (error) {
        dirty = true;
        options.onError?.(error);
      }
    },
    /** Drop pending work (sign-out clears the cache itself). */
    cancel(): void {
      clearTimer();
      dirty = false;
      latest = undefined;
    },
    isDirty: () => dirty,
    stats: () => ({ ...stats }),
  };
}

export type CacheWriter<T> = ReturnType<typeof createCacheWriter<T>>;
