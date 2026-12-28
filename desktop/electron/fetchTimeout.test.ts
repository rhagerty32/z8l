import assert from "node:assert/strict";
import test from "node:test";
import { fetchTextWithTimeout, fetchWithTimeout, FetchTimeoutError, gmailTimeoutMs } from "./fetchTimeout.js";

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

/** Headers arrive at once; the body only moves when the test lets it (or aborts). */
function stalledBody(init?: RequestInit): { response: Response; finish: (text: string) => void } {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      init?.signal?.addEventListener("abort", () => {
        try {
          controller.error(init.signal?.reason);
        } catch {
          /* already closed */
        }
      });
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "retry-after": "7" } }),
    finish: (text) => {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  };
}

test("fetchTextWithTimeout does not resolve at the headers; it waits for the body", async () => {
  let finish!: (text: string) => void;
  const impl = async (_url: string | URL, init?: RequestInit) => {
    const stalled = stalledBody(init);
    finish = stalled.finish;
    return stalled.response;
  };
  let settled = false;
  const pending = fetchTextWithTimeout(impl, "https://example.test", undefined, 5_000, "Gmail").then((r) => {
    settled = true;
    return r;
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(settled, false);
  finish('{"ok":true}');
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.text, '{"ok":true}');
  assert.equal(result.headers.get("retry-after"), "7");
});

test("a body that stalls after the headers still hits the deadline", async () => {
  const impl = async (_url: string | URL, init?: RequestInit) => stalledBody(init).response;
  await assert.rejects(fetchTextWithTimeout(impl, "https://example.test", undefined, 30, "Gmail"), (error: unknown) => {
    assert.ok(error instanceof FetchTimeoutError);
    assert.match((error as Error).message, /Gmail timed out/);
    return true;
  });
});

test("an outer abort during the body read is not reported as a timeout", async () => {
  const outer = new AbortController();
  const impl = async (_url: string | URL, init?: RequestInit) => stalledBody(init).response;
  const pending = fetchTextWithTimeout(impl, "https://example.test", { signal: outer.signal }, 60_000, "Gmail");
  await new Promise((resolve) => setTimeout(resolve, 10));
  outer.abort(new Error("user cancelled"));
  await assert.rejects(pending, /user cancelled/);
});

test("timedFetchText reads the body inside the deadline", async () => {
  const { timedFetchText } = await import("./fetchTimeout.js");
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL, init?: RequestInit) =>
    stalledBody(init).response) as typeof fetch;
  try {
    await assert.rejects(timedFetchText("https://example.test", undefined, 30, "Google sign-in"), (error: unknown) => {
      assert.ok(error instanceof FetchTimeoutError);
      return true;
    });
  } finally {
    globalThis.fetch = original;
  }
});
