import assert from "node:assert/strict";
import test from "node:test";
import { handleMuseInbox, memoryMuseStore, sha256Hex } from "./museInbox.ts";

const BASE = "https://abc.supabase.co/functions/v1/muse-inbox";

function deps(store = memoryMuseStore()) {
  return {
    store,
    publicBase: BASE,
    verifyIdentity: async (token: string) => {
      if (token !== "google-ok") throw Object.assign(new Error("bad token"), { status: 401 });
      return { email: "ryan@example.com", sub: "sub-1" };
    },
  };
}

async function open(store = memoryMuseStore()) {
  const response = await handleMuseInbox(
    new Request(`${BASE}/open`, { method: "POST", headers: { Authorization: "Bearer google-ok" } }),
    deps(store),
  );
  const body = (await response.json()) as { key: string; watchUrl: string; jobsUrl: string; ackUrl: string };
  return { store, response, body };
}

test("open returns a watch URL, jobs URL, and key", async () => {
  const { response, body } = await open();
  assert.equal(response.status, 200);
  assert.match(body.key, /^muse_/);
  assert.match(body.watchUrl, /^https:\/\/abc\.supabase\.co\/functions\/v1\/muse-inbox\/watch\/[A-Za-z0-9_-]+$/);
  assert.equal(body.jobsUrl, `${BASE}/jobs`);
  assert.equal(body.ackUrl, `${BASE}/ack`);
});

test("watch URL reports unread count and never returns the prompt", async () => {
  const { store, body } = await open();
  const empty = await handleMuseInbox(new Request(body.watchUrl), deps(store));
  assert.deepEqual(await empty.json(), { unread: 0, cursor: 0, has_unread: false });

  const posted = await handleMuseInbox(
    new Request(`${BASE}/jobs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: "thread1", prompt: "summarize this" }),
    }),
    deps(store),
  );
  assert.equal(posted.status, 200);

  const watch = await handleMuseInbox(new Request(body.watchUrl), deps(store));
  const seen = (await watch.json()) as { unread: number; cursor: number; has_unread: boolean };
  assert.equal(seen.unread, 1);
  assert.equal(seen.has_unread, true);
  assert.ok(seen.cursor > 0);
  assert.equal(JSON.stringify(seen).includes("summarize"), false);
});

test("Muse reads pending jobs with the key, then ack clears the watch", async () => {
  const { store, body } = await open();
  await handleMuseInbox(
    new Request(`${BASE}/jobs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: "thread1", prompt: "draft a reply" }),
    }),
    deps(store),
  );
  const listed = await handleMuseInbox(new Request(`${BASE}/jobs`, { headers: { Authorization: `Bearer ${body.key}` } }), deps(store));
  const payload = (await listed.json()) as { jobs: { id: string; threadId: string; prompt: string }[] };
  assert.equal(payload.jobs.length, 1);
  assert.equal(payload.jobs[0]?.threadId, "thread1");
  assert.equal(payload.jobs[0]?.prompt, "draft a reply");

  const acked = await handleMuseInbox(
    new Request(`${BASE}/ack`, {
      method: "POST",
      headers: { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [payload.jobs[0]!.id] }),
    }),
    deps(store),
  );
  assert.equal(acked.status, 200);
  const watch = await handleMuseInbox(new Request(body.watchUrl), deps(store));
  assert.equal(((await watch.json()) as { unread: number }).unread, 0);
});

test("a wrong key cannot read jobs, and a wrong watch token is 404", async () => {
  const { store, body } = await open();
  const denied = await handleMuseInbox(new Request(`${BASE}/jobs`, { headers: { Authorization: "Bearer muse_wrong" } }), deps(store));
  assert.equal(denied.status, 401);
  const missing = await handleMuseInbox(new Request(`${BASE}/watch/abcdefghijklmnopqrstuv`), deps(store));
  assert.equal(missing.status, 404);
  assert.equal((await sha256Hex(body.key)).length, 64);
});

test("open without a Google token is 401", async () => {
  const response = await handleMuseInbox(new Request(`${BASE}/open`, { method: "POST" }), deps());
  assert.equal(response.status, 401);
});

test("composer-draft job returns result text to the poller and acks", async () => {
  const { store, body } = await open();
  const auth = { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" };
  const posted = await handleMuseInbox(
    new Request(`${BASE}/jobs`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ threadId: "thread1", prompt: "draft it", kind: "composer-draft" }),
    }),
    deps(store),
  );
  const { id } = (await posted.json()) as { id: string };
  assert.ok(id);

  const pending = await handleMuseInbox(new Request(`${BASE}/result/${id}`, { headers: auth }), deps(store));
  assert.deepEqual(await pending.json(), { status: "pending" });

  const listed = await handleMuseInbox(new Request(`${BASE}/jobs`, { headers: auth }), deps(store));
  const jobs = ((await listed.json()) as { jobs: { kind: string }[] }).jobs;
  assert.equal(jobs[0].kind, "composer-draft");

  const saved = await handleMuseInbox(
    new Request(`${BASE}/result`, { method: "POST", headers: auth, body: JSON.stringify({ id, text: "Hi, Tuesday works." }) }),
    deps(store),
  );
  assert.equal(saved.status, 200);

  const done = await handleMuseInbox(new Request(`${BASE}/result/${id}`, { headers: auth }), deps(store));
  assert.deepEqual(await done.json(), { status: "done", text: "Hi, Tuesday works." });

  const watch = await handleMuseInbox(new Request(body.watchUrl), deps(store));
  assert.equal(((await watch.json()) as { unread: number }).unread, 0);
});

test("fast summary job carries context, streams partials without acking, dedupes pending", async () => {
  const { store, body } = await open();
  const auth = { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" };
  const context = {
    subject: "Pricing",
    participants: ["dean@example.com"],
    messages: [{ from: "Dean", sentAt: "2026-12-27T00:00:00Z", text: "Approved." }],
    summary: "Dean approved.",
  };
  const post = () =>
    handleMuseInbox(
      new Request(`${BASE}/jobs`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ threadId: "thread1", prompt: "summarize", kind: "muse-summary", context }),
      }),
      deps(store),
    );
  const { id } = (await (await post()).json()) as { id: string };
  assert.ok(id);
  // Reopening the thread reuses the pending precompute job.
  const again = (await (await post()).json()) as { id: string; deduped?: boolean };
  assert.equal(again.id, id);
  assert.equal(again.deduped, true);

  const listed = await handleMuseInbox(new Request(`${BASE}/jobs`, { headers: auth }), deps(store));
  const jobs = ((await listed.json()) as { jobs: { kind: string; context?: unknown }[] }).jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "muse-summary");
  assert.deepEqual(jobs[0].context, context);

  const partial = await handleMuseInbox(
    new Request(`${BASE}/result`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ id, partial_text: "Waiting on Dean", status: "streaming" }),
    }),
    deps(store),
  );
  assert.equal(partial.status, 200);
  const streaming = await handleMuseInbox(new Request(`${BASE}/result/${id}`, { headers: auth }), deps(store));
  assert.deepEqual(await streaming.json(), {
    status: "streaming",
    partial_text: "Waiting on Dean",
    partialText: "Waiting on Dean",
  });
  // A partial does not ack: the job is still pending for the helper.
  const watch = await handleMuseInbox(new Request(body.watchUrl), deps(store));
  assert.equal(((await watch.json()) as { unread: number }).unread, 1);

  await handleMuseInbox(
    new Request(`${BASE}/result`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ id, text: "Waiting on Dean to sign." }),
    }),
    deps(store),
  );
  const done = await handleMuseInbox(new Request(`${BASE}/result/${id}`, { headers: auth }), deps(store));
  assert.deepEqual(await done.json(), { status: "done", text: "Waiting on Dean to sign." });
});

test("context is stripped from plain jobs and junk context drops", async () => {
  const { store, body } = await open();
  const auth = { Authorization: `Bearer ${body.key}`, "Content-Type": "application/json" };
  await handleMuseInbox(
    new Request(`${BASE}/jobs`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ threadId: "thread1", prompt: "hi", context: { subject: "secret" } }),
    }),
    deps(store),
  );
  await handleMuseInbox(
    new Request(`${BASE}/jobs`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ threadId: "thread2", prompt: "draft", kind: "composer-draft", context: "junk" }),
    }),
    deps(store),
  );
  const listed = await handleMuseInbox(new Request(`${BASE}/jobs`, { headers: auth }), deps(store));
  const jobs = ((await listed.json()) as { jobs: { context?: unknown }[] }).jobs;
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].context, undefined);
  assert.equal(jobs[1].context, undefined);
});
