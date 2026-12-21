import assert from "node:assert/strict";
import test from "node:test";
import { fetchWithTimeout, FetchTimeoutError, gmailTimeoutMs } from "./fetchTimeout.js";

test("a hung fetch aborts at the deadline with a typed timeout", async () => {
  const hung = (_url: string | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  await assert.rejects(fetchWithTimeout(hung, "https://example.test", undefined, 20, "Gmail"), (error: unknown) => {
    assert.ok(error instanceof FetchTimeoutError);
    assert.match((error as Error).message, /Gmail timed out/);
    return true;
  });
});

test("a fast fetch passes through untouched", async () => {
  const ok = async () => new Response("{}", { status: 200 });
  const response = await fetchWithTimeout(ok, "https://example.test", { method: "POST" }, 1000);
  assert.equal(response.status, 200);
});

test("an outer abort still wins and is not reported as a timeout", async () => {
  const outer = new AbortController();
  const hung = (_url: string | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  const pending = fetchWithTimeout(hung, "https://example.test", { signal: outer.signal }, 60_000);
  outer.abort(new Error("user cancelled"));
  await assert.rejects(pending, /user cancelled/);
});

test("gmail deadlines: reads short, sends and attachments long", () => {
  assert.equal(gmailTimeoutMs("GET", "users/me/threads"), 30_000);
  assert.equal(gmailTimeoutMs("POST", "users/me/messages/send"), 120_000);
  assert.equal(gmailTimeoutMs("GET", "users/me/messages/m1/attachments/a1"), 120_000);
  assert.equal(gmailTimeoutMs("POST", "users/me/threads/t1/modify"), 45_000);
});
