import assert from "node:assert/strict";
import test from "node:test";
import { postMuseJob } from "./museInbox.js";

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
