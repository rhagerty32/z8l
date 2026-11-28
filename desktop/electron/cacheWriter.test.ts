import assert from "node:assert/strict";
import test from "node:test";
import { createCacheWriter, type CacheWriterIO } from "./cacheWriter.js";

function fakeIO() {
  const files = new Map<string, string>();
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let clock = 0;
  let nextId = 1;
  const log: string[] = [];
  const io: CacheWriterIO = {
    writeFile: async (p, d) => {
      log.push(`write ${p}`);
      files.set(p, d);
    },
    writeFileSync: (p, d) => {
      log.push(`writeSync ${p}`);
      files.set(p, d);
    },
    rename: async (a, b) => {
      log.push(`rename ${a} -> ${b}`);
      files.set(b, files.get(a)!);
      files.delete(a);
    },
    renameSync: (a, b) => {
      log.push(`renameSync ${a} -> ${b}`);
      files.set(b, files.get(a)!);
      files.delete(a);
    },
    unlink: async (p) => {
      files.delete(p);
    },
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ fn, at: clock + ms, id });
      return id;
    },
    clearTimer: (h) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => clock,
  };
  const advance = (ms: number) => {
    clock += ms;
    for (const t of timers.filter((x) => x.at <= clock)) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  return { io, files, advance, log, timers };
}

const flushMicrotasks = () => new Promise((r) => setImmediate(r));

test("a burst of changes becomes one write of the newest value", async () => {
  const f = fakeIO();
  const writer = createCacheWriter<{ n: number }>({ path: () => "mail.json", serialize: JSON.stringify, io: f.io, delayMs: 1000 });
  for (let n = 1; n <= 20; n++) {
    writer.schedule({ n });
    f.advance(100);
  }
  assert.equal(f.files.has("mail.json"), false, "nothing is written while changes keep arriving");
  f.advance(1000);
  await flushMicrotasks();
  assert.equal(writer.stats().writes, 1);
  assert.equal(f.files.get("mail.json"), '{"n":20}');
});

test("a steady stream still gets written by the max wait", async () => {
  const f = fakeIO();
  const writer = createCacheWriter<number>({ path: () => "mail.json", serialize: String, io: f.io, delayMs: 1000, maxWaitMs: 3000 });
  for (let i = 1; i <= 8; i++) {
    writer.schedule(i);
    f.advance(500);
  }
  await flushMicrotasks();
  assert.ok(writer.stats().writes >= 1, "wrote during the stream");
});

test("writes go to a temp file and rename into place, never a partial target", async () => {
  const f = fakeIO();
  const writer = createCacheWriter<string>({ path: () => "mail.json", serialize: (v) => v, io: f.io, delayMs: 10 });
  writer.schedule("hello");
  await writer.flush();
  assert.match(f.log[0]!, /^write mail\.json\.tmp-\d+$/);
  assert.match(f.log[1]!, /^rename mail\.json\.tmp-\d+ -> mail\.json$/);
  assert.equal([...f.files.keys()].join(), "mail.json");
});

test("flushSync writes now and cancels the pending timer", () => {
  const f = fakeIO();
  const writer = createCacheWriter<string>({ path: () => "mail.json", serialize: (v) => v, io: f.io, delayMs: 5000 });
  writer.schedule("a");
  writer.schedule("b");
  writer.flushSync();
  assert.equal(f.files.get("mail.json"), "b");
  assert.equal(f.timers.length, 0);
  assert.equal(writer.isDirty(), false);
  f.advance(10_000);
  assert.equal(writer.stats().writes, 1);
});

test("nothing is written when nothing changed", async () => {
  const f = fakeIO();
  const writer = createCacheWriter<string>({ path: () => "mail.json", serialize: (v) => v, io: f.io });
  await writer.flush();
  writer.flushSync();
  assert.equal(f.log.length, 0);
});

test("a failed write keeps the change dirty so the next flush retries it", async () => {
  const f = fakeIO();
  let fail = true;
  const errors: unknown[] = [];
  const io = { ...f.io, writeFile: async (p: string, d: string) => { if (fail) throw new Error("disk full"); await f.io.writeFile(p, d); } };
  const writer = createCacheWriter<string>({ path: () => "mail.json", serialize: (v) => v, io, onError: (e) => errors.push(e) });
  writer.schedule("x");
  await writer.flush();
  assert.equal(errors.length, 1);
  assert.equal(writer.isDirty(), true);
  fail = false;
  await writer.flush();
  assert.equal(f.files.get("mail.json"), "x");
});

test("a slow older async write cannot overwrite a newer synchronous flush", async () => {
  const f = fakeIO();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const io = { ...f.io, writeFile: async (p: string, d: string) => { await gate; await f.io.writeFile(p, d); } };
  const writer = createCacheWriter<string>({ path: () => "mail.json", serialize: (v) => v, io });
  writer.schedule("old");
  const pending = writer.flush();
  await flushMicrotasks();
  writer.schedule("new");
  writer.flushSync();
  release();
  await pending;
  assert.equal(f.files.get("mail.json"), "new");
  assert.equal(writer.stats().skippedStale, 1);
});
