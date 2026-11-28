import assert from "node:assert/strict";
import test from "node:test";
import {
  isSafePostTarget,
  parseListUnsubscribe,
  parseMailto,
  postOneClick,
  runUnsubscribe,
  type UnsubscribeDeps,
} from "./unsubscribe.js";
import type { UnsubscribeInfo } from "./types.js";

test("parses https and mailto targets and requires the Post header for one-click", () => {
  const header = "<mailto:unsub@list.example.com?subject=unsubscribe>, <https://list.example.com/u/abc?x=1>";
  assert.deepEqual(parseListUnsubscribe(header, "List-Unsubscribe=One-Click"), {
    oneClick: true,
    https: "https://list.example.com/u/abc?x=1",
    mailto: "mailto:unsub@list.example.com?subject=unsubscribe",
  });
  assert.equal(parseListUnsubscribe(header)?.oneClick, false);
  assert.equal(parseListUnsubscribe(header, "something-else")?.oneClick, false);
  assert.equal(parseListUnsubscribe("<mailto:a@b.co>", "List-Unsubscribe=One-Click")?.oneClick, false, "one-click needs https");
  assert.equal(parseListUnsubscribe("<http://list.example.com/u>", "List-Unsubscribe=One-Click")?.oneClick, false, "http is not one-click");
  assert.equal(parseListUnsubscribe("<http://list.example.com/u>")?.http, "http://list.example.com/u");
  assert.equal(parseListUnsubscribe(undefined), undefined);
  assert.equal(parseListUnsubscribe("<ftp://x>, javascript:alert(1)"), undefined);
  assert.equal(parseListUnsubscribe("<https://a.example.com/\n  u/1>")?.https, "https://a.example.com/u/1", "folded header lines");
});

test("POST targets must be public https hostnames", () => {
  assert.equal(isSafePostTarget("https://list.example.com/u"), true);
  for (const bad of [
    "http://list.example.com/u",
    "https://localhost/u",
    "https://127.0.0.1/u",
    "https://192.168.1.5/u",
    "https://[::1]/u",
    "https://printer.local/u",
    "https://intranet/u",
    "https://user:pw@list.example.com/u",
    "javascript:alert(1)",
    "not a url",
  ]) {
    assert.equal(isSafePostTarget(bad), false, bad);
  }
});

test("mailto: subject and body come from the URL, header injection is stripped", () => {
  assert.deepEqual(parseMailto("mailto:unsub@list.example.com?subject=Unsubscribe%20me&body=please"), {
    to: "unsub@list.example.com",
    subject: "Unsubscribe me",
    body: "please",
  });
  assert.deepEqual(parseMailto("mailto:u@x.io"), { to: "u@x.io", subject: "unsubscribe", body: "unsubscribe" });
  assert.equal(parseMailto("mailto:u@x.io?subject=hi%0D%0ABcc:%20evil@x.io")?.subject, "hi Bcc: evil@x.io");
  assert.equal(parseMailto("mailto:u@x.io,v@x.io")?.to, "u@x.io", "first recipient only");
  assert.equal(parseMailto("mailto:not-an-address"), null);
  assert.equal(parseMailto("https://x.io"), null);
});

function recorder(responses: (call: number, url: URL) => Response) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = (async (input: URL | string, init: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return responses(calls.length, url);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("one-click POSTs List-Unsubscribe=One-Click with no cookies and no automatic redirects", async () => {
  const { calls, fetchImpl } = recorder(() => new Response("ok", { status: 200 }));
  const result = await postOneClick("https://list.example.com/u/1?t=abc", fetchImpl);
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  const init = calls[0]!.init;
  assert.equal(init.method, "POST");
  assert.equal(init.body, "List-Unsubscribe=One-Click");
  assert.equal(init.redirect, "manual");
  assert.equal(init.credentials, "omit");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(Object.keys(headers).some((k) => /cookie|authorization/i.test(k)), false);
});

test("a redirect to another host is not followed; a same-origin 307 keeps the POST", async () => {
  const cross = recorder(() => new Response(null, { status: 302, headers: { Location: "https://evil.example.net/" } }));
  const a = await postOneClick("https://list.example.com/u", cross.fetchImpl);
  assert.equal(a.ok, false);
  assert.equal(cross.calls.length, 1);

  const crossed307 = recorder(() => new Response(null, { status: 307, headers: { Location: "https://other.example.com/u" } }));
  assert.equal((await postOneClick("https://list.example.com/u", crossed307.fetchImpl)).ok, false);
  assert.equal(crossed307.calls.length, 1);

  const same = recorder((call) =>
    call === 1 ? new Response(null, { status: 307, headers: { Location: "/u/confirmed" } }) : new Response("ok", { status: 200 }),
  );
  const b = await postOneClick("https://list.example.com/u", same.fetchImpl);
  assert.equal(b.ok, true);
  assert.equal(same.calls[1]!.init.method, "POST");
  assert.equal(same.calls[1]!.url.pathname, "/u/confirmed");

  const loop = recorder(() => new Response(null, { status: 307, headers: { Location: "/again" } }));
  assert.equal((await postOneClick("https://list.example.com/u", loop.fetchImpl)).ok, false);
  assert.ok(loop.calls.length <= 4);
});

test("a 4xx/5xx answer or a network error is a failure", async () => {
  assert.equal((await postOneClick("https://list.example.com/u", recorder(() => new Response("no", { status: 405 })).fetchImpl)).ok, false);
  const boom = (async () => {
    throw new Error("ECONNRESET");
  }) as typeof fetch;
  const result = await postOneClick("https://list.example.com/u", boom);
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /ECONNRESET/);
});

function deps(overrides: Partial<UnsubscribeDeps> = {}) {
  const log: string[] = [];
  const base: UnsubscribeDeps = {
    fetchImpl: (async () => {
      log.push("post");
      return new Response("ok", { status: 200 });
    }) as typeof fetch,
    confirmMailto: async () => {
      log.push("confirm");
      return true;
    },
    sendMailto: async () => void log.push("send"),
    openExternal: async (url) => void log.push(`open ${url}`),
  };
  return { log, deps: { ...base, ...overrides } };
}

const ONE_CLICK: UnsubscribeInfo = { oneClick: true, https: "https://list.example.com/u", mailto: "mailto:u@list.example.com" };

test("order: one-click first, and nothing else runs when it works", async () => {
  const { log, deps: d } = deps();
  const result = await runUnsubscribe(ONE_CLICK, undefined, "Acme", d);
  assert.deepEqual(log, ["post"]);
  assert.equal(result.ok, true);
  assert.equal(result.method, "one-click");
  assert.match(result.message, /Unsubscribed from Acme/);
});

test("one-click failure falls to mailto after a confirm, then to the browser", async () => {
  const failing = async () => new Response("no", { status: 500 });
  const first = deps({ fetchImpl: failing as unknown as typeof fetch });
  const sent = await runUnsubscribe(ONE_CLICK, undefined, "Acme", first.deps);
  assert.deepEqual(first.log, ["confirm", "send"]);
  assert.equal(sent.method, "mailto");
  assert.equal(sent.ok, true);

  const sendFails = deps({
    fetchImpl: failing as unknown as typeof fetch,
    sendMailto: async () => {
      throw new Error("quota");
    },
  });
  const opened = await runUnsubscribe(ONE_CLICK, undefined, "Acme", sendFails.deps);
  assert.equal(opened.method, "browser");
  assert.ok(sendFails.log.includes("open https://list.example.com/u"));
});

test("declining the mailto confirm cancels and does not open a browser", async () => {
  const d = deps({ confirmMailto: async () => false });
  const result = await runUnsubscribe({ oneClick: false, https: "https://list.example.com/u", mailto: "mailto:u@list.example.com" }, undefined, "Acme", d.deps);
  assert.equal(result.canceled, true);
  assert.equal(result.ok, false);
  assert.deepEqual(d.log, []);
});

test("https without the Post header opens the browser, never POSTs", async () => {
  const d = deps();
  const result = await runUnsubscribe({ oneClick: false, https: "https://list.example.com/u" }, undefined, "Acme", d.deps);
  assert.deepEqual(d.log, ["open https://list.example.com/u"]);
  assert.equal(result.method, "browser");
});

test("a body link is the last resort; no link at all is a clear failure", async () => {
  const d = deps();
  const viaBody = await runUnsubscribe(undefined, "https://news.example.com/unsubscribe?u=1", "Acme", d.deps);
  assert.equal(viaBody.method, "browser");
  assert.deepEqual(d.log, ["open https://news.example.com/unsubscribe?u=1"]);

  const none = await runUnsubscribe(undefined, undefined, "Acme", deps().deps);
  assert.equal(none.ok, false);
  assert.equal(none.method, "none");

  const unsafeBody = await runUnsubscribe(undefined, "javascript:alert(1)", "Acme", deps().deps);
  assert.equal(unsafeBody.ok, false);
});

test("a failed one-click with no other route reports why", async () => {
  const d = deps({ fetchImpl: (async () => new Response("no", { status: 405 })) as unknown as typeof fetch });
  const result = await runUnsubscribe({ oneClick: true, https: "https://list.example.com/u" }, undefined, "Acme", d.deps);
  assert.equal(result.method, "browser", "https link is still opened in the browser");
  assert.match(result.message, /405/);
});
