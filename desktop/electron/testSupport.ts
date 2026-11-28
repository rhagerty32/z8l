import type { Clock } from "./gmailQuota.js";

/** Virtual time for tests. `sleep` resolves only when the test advances the clock. */
export class FakeClock implements Clock {
  private time: number;
  private timers: { at: number; seq: number; resolve: () => void }[] = [];
  private seq = 0;

  constructor(start = 1_700_000_000_000) {
    this.time = start;
  }

  now(): number {
    return this.time;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.timers.push({ at: this.time + Math.max(0, ms), seq: this.seq++, resolve });
    });
  }

  get pending(): number {
    return this.timers.length;
  }

  /** Jump to the next timer and fire everything due at that instant. False when nothing is waiting. */
  advanceToNext(): boolean {
    if (this.timers.length === 0) return false;
    this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const next = this.timers[0]!.at;
    this.time = Math.max(this.time, next);
    const due = this.timers.filter((timer) => timer.at <= this.time);
    this.timers = this.timers.filter((timer) => timer.at > this.time);
    for (const timer of due) timer.resolve();
    return true;
  }

  /** Move forward `ms`, firing timers in order and letting promise chains run between them. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    await tick();
    while (this.timers.length > 0) {
      this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (this.timers[0]!.at > end) break;
      this.advanceToNext();
      await tick();
    }
    this.time = Math.max(this.time, end);
    await tick();
  }

  /** Run until `promise` settles, jumping virtual time whenever everything is waiting on a timer. */
  async settle<T>(promise: Promise<T>): Promise<T> {
    let done = false;
    let value!: T;
    let failure: unknown;
    let failed = false;
    promise.then(
      (result) => {
        value = result;
        done = true;
      },
      (error) => {
        failure = error;
        failed = true;
        done = true;
      },
    );
    for (let guard = 0; guard < 1_000_000 && !done; guard += 1) {
      await tick();
      if (done) break;
      if (!this.advanceToNext()) {
        await tick();
        if (!done) throw new Error("deadlock: nothing is waiting on the clock");
      }
    }
    if (failed) throw failure;
    return value;
  }
}

/** Let queued promise callbacks and stubbed fetches finish. */
export function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
}
