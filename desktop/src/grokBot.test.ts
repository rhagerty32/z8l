import assert from "node:assert/strict";
import test from "node:test";
import { copyText } from "./grokBotCopy.ts";
import {
  GROK_BOT_PRESETS,
  GROK_BOT_SETUP_MESSAGE,
  grokBotAuthorization,
  migrateGrokBotConfig,
  webhookSecretToken,
} from "./grokBotConfig.ts";
import { grokBotTestBlocker, runGrokBotTest } from "./grokBotTest.ts";

const URL_OK = "https://api2.cursor.sh/automations/webhook/abc";

test("migration: a saved Authorization: Bearer header becomes the key", () => {
  const next = migrateGrokBotConfig({
    enabled: true,
    postUrl: ` ${URL_OK} `,
    header: "Authorization: Bearer crsr_abc123",
    key: "",
  });
  assert.deepEqual(next, { enabled: true, postUrl: URL_OK, key: "crsr_abc123" });
  assert.equal("header" in next, false);
});

test("migration: an existing key wins, and a pasted Bearer prefix is cleaned off it", () => {
  assert.equal(migrateGrokBotConfig({ key: "Bearer crsr_k", header: "Authorization: Bearer crsr_other" }).key, "crsr_k");
  assert.equal(migrateGrokBotConfig({ key: "Authorization: Bearer crsr_k" }).key, "crsr_k");
  assert.equal(migrateGrokBotConfig({ key: '"crsr_k"' }).key, "crsr_k");
});

test("migration: a bare header name is dropped and never becomes the key", () => {
  assert.equal(migrateGrokBotConfig({ header: "X-Api-Key", key: "" }).key, "");
  assert.equal(migrateGrokBotConfig({ header: "Authorization", key: "crsr_k" }).key, "crsr_k");
});

test("migration: junk and missing config fall back to an empty, disabled config", () => {
  assert.deepEqual(migrateGrokBotConfig(undefined), { enabled: false, postUrl: "", key: "" });
  assert.deepEqual(migrateGrokBotConfig("nope"), { enabled: false, postUrl: "", key: "" });
  assert.deepEqual(migrateGrokBotConfig({ enabled: "yes", postUrl: 4, key: null }), { enabled: false, postUrl: "", key: "" });
});

test("Bearer header is built once, from just the key", () => {
  assert.equal(grokBotAuthorization("crsr_abc"), "Bearer crsr_abc");
  assert.equal(grokBotAuthorization("Bearer  crsr_abc"), "Bearer crsr_abc");
  assert.equal(grokBotAuthorization("Authorization: Bearer Bearer crsr_abc"), "Bearer crsr_abc");
  assert.equal(webhookSecretToken("  crsr_abc  "), "crsr_abc");
});

test("test button cannot start without a URL and key, and says which one is missing", async () => {
  assert.equal(grokBotTestBlocker({ postUrl: "", key: "k" }), "url");
  assert.equal(grokBotTestBlocker({ postUrl: URL_OK, key: " " }), "key");
  assert.equal(grokBotTestBlocker({ postUrl: URL_OK, key: "k" }), null);
  let called = 0;
  const api = { postWebhook: async () => { called += 1; return { ok: true, status: 200 }; } };
  const noUrl = await runGrokBotTest(api, { postUrl: "", key: "k" });
  assert.equal(noUrl.phase === "error" && noUrl.field, "url");
  const noKey = await runGrokBotTest(api, { postUrl: URL_OK, key: "" });
  assert.equal(noKey.phase === "error" && noKey.field, "key");
  assert.equal(called, 0);
});

test("test send: delivered shows the 2xx status", async () => {
  const seen: unknown[] = [];
  const api = {
    postWebhook: async (payload: unknown) => {
      seen.push(payload);
      return { ok: true, status: 200 };
    },
  };
  const state = await runGrokBotTest(api, { postUrl: ` ${URL_OK} `, key: "crsr_k" });
  assert.equal(state.phase, "ok");
  if (state.phase === "ok") {
    assert.equal(state.status, 200);
    assert.match(state.message, /Delivered \(200\)/);
  }
  assert.deepEqual(seen, [{ url: URL_OK, key: "crsr_k", kind: "test" }]);
});

test("test send: 401 points at the key, 404 at the URL, network has no status", async () => {
  const run = (result: object) => runGrokBotTest({ postWebhook: async () => result as never }, { postUrl: URL_OK, key: "crsr_secret" });
  const auth = await run({ ok: false, status: 401, failure: "auth", error: "401: the key was rejected." });
  assert.equal(auth.phase === "error" && auth.field, "key");
  assert.equal(auth.phase === "error" && auth.status, 401);
  const missing = await run({ ok: false, status: 404, failure: "not-found", error: "404: no webhook at that URL." });
  assert.equal(missing.phase === "error" && missing.field, "url");
  const down = await run({ ok: false, failure: "network", error: "Could not reach Grok Bot." });
  assert.equal(down.phase === "error" && down.status, undefined);
  for (const state of [auth, missing, down]) assert.equal(JSON.stringify(state).includes("crsr_secret"), false);
});

test("test send: a thrown IPC error and a missing desktop API both end in an error, never a hang", async () => {
  const thrown = await runGrokBotTest({ postWebhook: async () => { throw new Error("ipc"); } }, { postUrl: URL_OK, key: "k" });
  assert.equal(thrown.phase, "error");
  const web = await runGrokBotTest(null, { postUrl: URL_OK, key: "k" });
  assert.equal(web.phase, "error");
});

test("setup message is exactly what Ryan specified, and copy writes it to the clipboard", async () => {
  assert.equal(
    GROK_BOT_SETUP_MESSAGE,
    'Create a routine called "z8l webhook" with a webhook trigger. Each POST comes from my z8l mail app with an email thread and a prompt. Open the thread in my connected Gmail and do what the prompt says. Never send anything yourself; bring any reply to me as a draft card. Then give me the webhook URL and where to copy the secret.',
  );
  const written: string[] = [];
  assert.equal(await copyText(GROK_BOT_SETUP_MESSAGE, { writeText: async (text) => void written.push(text) }), true);
  assert.deepEqual(written, [GROK_BOT_SETUP_MESSAGE]);
  assert.equal(await copyText("x", { writeText: async () => { throw new Error("denied"); } }), false);
  assert.equal(await copyText("x", undefined), false);
});

test("popover presets: the four asked for, each with a prompt that never sends mail", () => {
  const labels = GROK_BOT_PRESETS.map((preset) => preset.label);
  for (const label of ["Draft a reply", "Summarize", "Extract action items", "Create follow-up"]) assert.ok(labels.includes(label), label);
  assert.equal(new Set(GROK_BOT_PRESETS.map((preset) => preset.id)).size, GROK_BOT_PRESETS.length);
  for (const preset of GROK_BOT_PRESETS.filter((p) => /draft/.test(p.prompt))) assert.match(preset.prompt, /Do not send/);
});
