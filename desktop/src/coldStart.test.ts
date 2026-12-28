import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { localInboxFromSnapshot } from "./coldStart.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const empty = { conversations: [] as { id: string }[], messages: {}, people: {} };

test("a signed-in local snapshot paints the saved inbox without waiting on the network", () => {
  const view = localInboxFromSnapshot(
    {
      google: { email: "me@example.com" },
      conversations: [{ id: "t1" }],
      messages: { t1: [{ id: "m1" }] },
      people: { "a@example.com": { email: "a@example.com" } },
    },
    empty,
  );
  assert.equal(view.showMail, true);
  assert.deepEqual(view.conversations, [{ id: "t1" }]);
  assert.equal(view.messages.t1?.[0]?.id, "m1");
});

test("a signed-out snapshot never paints stale account mail", () => {
  const view = localInboxFromSnapshot(
    {
      google: null,
      conversations: [{ id: "stale" }],
      messages: { stale: [{ id: "m" }] },
      people: { "a@example.com": { email: "a@example.com" } },
    },
    empty,
  );
  assert.equal(view.showMail, false);
  assert.deepEqual(view.conversations, []);
  assert.deepEqual(view.messages, {});
  assert.deepEqual(view.people, {});
});

test("boot applies the local snapshot before contact files or draft status", () => {
  const store = read("./store.ts");
  const boot = store.slice(store.indexOf("export async function boot()"), store.indexOf("let remoteSearchGen"));
  const bootstrapAt = boot.indexOf("api.bootstrap()");
  const snapshotAt = boot.indexOf("applySnapshot(snapshot, true)");
  const readyAt = boot.indexOf("markShellReady()", snapshotAt);
  const overridesAt = boot.indexOf("syncContactOverridesWithDisk()", snapshotAt);
  const draftAt = boot.indexOf("draftStatus", snapshotAt);
  assert.ok(bootstrapAt >= 0 && snapshotAt > bootstrapAt);
  assert.ok(readyAt > snapshotAt, "the shell paints as soon as the local snapshot is applied");
  assert.ok(overridesAt > readyAt, "contact overrides load after the first paint");
  assert.ok(draftAt > readyAt, "draft status loads after the first paint");
});

test("bootstrap reads the local mailbox and does not refresh auth or call Gmail", () => {
  const worker = read("../electron/syncWorker.ts");
  const bootstrap = worker.slice(worker.indexOf("bootstrap(): Bootstrap"), worker.indexOf("private flags()"));
  assert.match(bootstrap, /this\.cache/);
  assert.doesNotMatch(bootstrap, /validAccessToken/);
  assert.doesNotMatch(bootstrap, /queueSync/);
  assert.doesNotMatch(bootstrap, /GmailSync/);
});

test("restore opens the window from disk and leaves network sync for later", () => {
  const main = read("../electron/main.ts");
  const readyAt = main.indexOf("app.whenReady()");
  const ready = main.slice(readyAt, main.indexOf("let apnsQuietSent", readyAt));
  assert.match(ready, /syncWorker\.restore\(\)/);
  assert.match(ready, /createWindow\(\)/);
  // IPC is registered before the window loads, the window is created early so
  // the renderer parses in parallel, and restore still runs in the same
  // whenReady turn — before any bootstrap IPC can be handled and before the
  // deferred services.
  assert.ok(ready.indexOf("registerIpc()") < ready.indexOf("createWindow()"));
  assert.ok(ready.indexOf("createWindow()") < ready.indexOf("syncWorker.restore()"));
  assert.ok(ready.indexOf("syncWorker.restore()") < ready.indexOf("setImmediate("));
  const worker = read("../electron/syncWorker.ts");
  const restore = worker.slice(worker.indexOf("restore(): void"), worker.indexOf("bootstrap(): Bootstrap"));
  assert.match(restore, /deferRestoreWork|setImmediate|queueMicrotask/);
  assert.match(restore, /tokenStore\.load\(\)/);
});
