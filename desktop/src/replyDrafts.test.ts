import assert from "node:assert/strict";
import test from "node:test";
import { REPLY_DRAFTS_STORAGE_KEY, REPLY_DRAFT_MAX_AGE_MS, createReplyDraftStore, draftHasText } from "./replyDrafts.ts";

function fakeStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(REPLY_DRAFTS_STORAGE_KEY, initial);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    api: {
      set: (fn: () => void) => {
        const id = next++;
        pending.set(id, fn);
        return id;
      },
      clear: (handle: unknown) => void pending.delete(handle as number),
    },
    fire() {
      const jobs = [...pending.values()];
      pending.clear();
      for (const job of jobs) job();
    },
    get size() {
      return pending.size;
    },
  };
}

test("draftHasText ignores markup, nbsp and whitespace", () => {
  assert.equal(draftHasText(""), false);
  assert.equal(draftHasText("<br>"), false);
  assert.equal(draftHasText("<p>&nbsp;</p><div> </div>"), false);
  assert.equal(draftHasText("<p>hi</p>"), true);
});

test("typing is kept in memory at once, so send and thread switches see it", () => {
  const store = createReplyDraftStore({ timers: fakeTimers().api });
  store.edit("t1", "<p>hello</p>");
  assert.equal(store.get("t1"), "<p>hello</p>");
  assert.equal(store.get("t2"), "");
});

test("typing does not notify the app; only empty/non-empty flips and outside changes do", () => {
  const store = createReplyDraftStore({ timers: fakeTimers().api });
  let external = 0;
  let text = 0;
  store.subscribeExternal("t1", () => external++);
  store.subscribeHasText("t1", () => text++);
  store.edit("t1", "<p>h</p>");
  store.edit("t1", "<p>he</p>");
  store.edit("t1", "<p>hel</p>");
  assert.equal(external, 0);
  assert.equal(text, 1, "one flip from empty to text");
  store.edit("t1", "");
  assert.equal(text, 2);
  assert.equal(external, 0);
  store.set("t1", "<p>from AI</p>");
  assert.equal(external, 1);
  assert.equal(store.getExternal("t1").html, "<p>from AI</p>");
});

test("the external snapshot object is stable until set or clear", () => {
  const store = createReplyDraftStore({ timers: fakeTimers().api });
  const a = store.getExternal("t1");
  store.edit("t1", "<p>x</p>");
  assert.equal(store.getExternal("t1"), a);
  store.set("t1", "<p>y</p>");
  const b = store.getExternal("t1");
  assert.notEqual(b, a);
  assert.equal(b.rev, a.rev + 1);
  store.clear("t1");
  assert.equal(store.getExternal("t1").html, "");
  assert.equal(store.get("t1"), "");
  assert.equal(store.hasText("t1"), false);
});

test("each keystroke writes storage at once", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const store = createReplyDraftStore({ storage, timers: timers.api });
  store.edit("t1", "<p>a</p>");
  assert.equal(JSON.parse(storage.data.get(REPLY_DRAFTS_STORAGE_KEY)!).t1.html, "<p>a</p>");
  store.edit("t1", "<p>ab</p>");
  store.edit("t1", "<p>abc</p>");
  assert.equal(store.saveCount, 3);
  assert.equal(timers.size, 0);
  const saved = JSON.parse(storage.data.get(REPLY_DRAFTS_STORAGE_KEY)!);
  assert.equal(saved.t1.html, "<p>abc</p>");
});

test("a delayed store still coalesces a burst into one write", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const store = createReplyDraftStore({ storage, timers: timers.api, delayMs: 400 });
  for (const text of ["<p>a</p>", "<p>ab</p>", "<p>abc</p>"]) store.edit("t1", text);
  assert.equal(storage.data.has(REPLY_DRAFTS_STORAGE_KEY), false, "nothing written yet");
  assert.equal(timers.size, 1);
  timers.fire();
  assert.equal(store.saveCount, 1);
  const saved = JSON.parse(storage.data.get(REPLY_DRAFTS_STORAGE_KEY)!);
  assert.equal(saved.t1.html, "<p>abc</p>");
});

test("a restart keeps drafts that have text, and drops empty ones", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const first = createReplyDraftStore({ storage, timers: timers.api });
  first.edit("keep", "<p>draft</p>");
  first.edit("empty", "<p><br></p>");
  first.flush();
  const second = createReplyDraftStore({ storage, timers: fakeTimers().api });
  assert.equal(second.get("keep"), "<p>draft</p>");
  assert.equal(second.hasText("keep"), true);
  assert.equal(second.get("empty"), "");
});

test("flush writes a delayed save right away and cancels the pending timer", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const store = createReplyDraftStore({ storage, timers: timers.api, delayMs: 400 });
  store.edit("t1", "<p>x</p>");
  store.flush();
  assert.equal(timers.size, 0);
  assert.equal(store.saveCount, 1);
  store.flush();
  assert.equal(store.saveCount, 1, "nothing pending, nothing written");
});

test("set does not bump the editor when the html is already current", () => {
  const store = createReplyDraftStore({ timers: fakeTimers().api });
  store.edit("t1", "<p>typed</p>");
  const before = store.getExternal("t1");
  store.set("t1", "<p>typed</p>");
  assert.equal(store.getExternal("t1"), before);
});

test("a sent or discarded draft does not come back after a restart", () => {
  const storage = fakeStorage();
  const timers = fakeTimers();
  const store = createReplyDraftStore({ storage, timers: timers.api });
  store.edit("t1", "<p>hello</p>");
  store.flush();
  store.clear("t1");
  store.flush();
  const restarted = createReplyDraftStore({ storage, timers: fakeTimers().api });
  assert.equal(restarted.get("t1"), "");
});

test("drafts older than the max age are dropped at load; corrupt storage is ignored", () => {
  const now = 10_000_000_000;
  const stale = JSON.stringify({
    old: { html: "<p>old</p>", at: now - REPLY_DRAFT_MAX_AGE_MS - 1 },
    fresh: { html: "<p>fresh</p>", at: now - 1000 },
  });
  const store = createReplyDraftStore({ storage: fakeStorage(stale), now: () => now });
  assert.equal(store.get("old"), "");
  assert.equal(store.get("fresh"), "<p>fresh</p>");
  const broken = createReplyDraftStore({ storage: fakeStorage("{nope") });
  assert.equal(broken.get("anything"), "");
});

test("subscriptions are per thread and can be removed", () => {
  const store = createReplyDraftStore({ timers: fakeTimers().api });
  let a = 0;
  let b = 0;
  const offA = store.subscribeExternal("a", () => a++);
  store.subscribeExternal("b", () => b++);
  store.set("a", "<p>1</p>");
  offA();
  store.set("a", "<p>2</p>");
  store.set("b", "<p>3</p>");
  assert.equal(a, 1);
  assert.equal(b, 1);
});
