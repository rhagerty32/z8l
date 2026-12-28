import assert from "node:assert/strict";
import test from "node:test";
import { pollMuseResult, postMuseJob } from "./museInbox.js";

const JOBS = "https://abc.supabase.co/functions/v1/muse-inbox/jobs";

test("a Muse send posts the thread and prompt with the inbox key", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const result = await postMuseJob(
    { jobsUrl: JOBS, key: "muse_abc", threadId: "t1", prompt: " hi " },
    async (url, init) => {
      calls.push({ url, init });
      return new Response("{}", { status: 200 });
    },
  );
  assert.deepEqual(result, { ok: true, status: 200, id: undefined });
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer muse_abc");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { threadId: "t1", prompt: "hi" });
});

test("a Muse test posts the fixed test job", async () => {
  const calls: { init: RequestInit }[] = [];
  const result = await postMuseJob({ jobsUrl: JOBS, key: "muse_abc", kind: "test" }, async (_url, init) => {
    calls.push({ init });
    return new Response("{}", { status: 200 });
  });
  assert.equal(result.ok, true);
  const body = JSON.parse(String(calls[0]!.init.body));
  assert.equal(body.test, true);
  assert.match(body.prompt, /test from z8l/);
});

test("a composer draft posts its kind and returns the job id; result polls beside jobs", async () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  const posted = await postMuseJob(
    { jobsUrl: JOBS, key: "muse_abc", kind: "composer-draft", threadId: "t1", prompt: "draft" },
    async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init.body)), { threadId: "t1", prompt: "draft", kind: "composer-draft" });
      return new Response(JSON.stringify({ ok: true, id }), { status: 200 });
    },
  );
  assert.equal(posted.id, id);
  const result = await pollMuseResult({ jobsUrl: JOBS, key: "muse_abc", id }, async (url) => {
    assert.equal(url, `https://abc.supabase.co/functions/v1/muse-inbox/result/${id}`);
    return new Response(JSON.stringify({ status: "done", text: "Hi." }), { status: 200 });
  });
  assert.deepEqual(result, { ok: true, status: "done", text: "Hi." });
});

test("a fast summary job carries context; streaming partials poll through", async () => {
  const id = "123e4567-e89b-12d3-a456-426614174001";
  const context = {
    subject: "Pricing",
    participants: ["dean@example.com"],
    messages: [{ from: "Dean", text: "Approved." }],
    summary: "Dean approved.",
  };
  const posted = await postMuseJob(
    { jobsUrl: JOBS, key: "muse_abc", kind: "muse-summary", threadId: "t1", prompt: "summarize", context },
    async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init.body)), {
        threadId: "t1",
        prompt: "summarize",
        kind: "muse-summary",
        context,
      });
      return new Response(JSON.stringify({ ok: true, id }), { status: 200 });
    },
  );
  assert.equal(posted.id, id);
  const streaming = await pollMuseResult({ jobsUrl: JOBS, key: "muse_abc", id }, async () =>
    new Response(JSON.stringify({ status: "streaming", partial_text: "Waiting on" }), { status: 200 }),
  );
  assert.deepEqual(streaming, { ok: true, status: "streaming", partialText: "Waiting on" });
});
