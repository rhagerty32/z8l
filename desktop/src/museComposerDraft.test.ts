import assert from "node:assert/strict";
import test from "node:test";
import { museComposerPrompt, waitForMuseDraft } from "./museComposerDraft.ts";

test("composer prompt asks for insert-only text via the result endpoint", () => {
  const prompt = museComposerPrompt("Say yes, Tuesday works", "Hi —");
  assert.match(prompt, /ONLY the reply text/);
  assert.match(prompt, /Do not send/);
  assert.match(prompt, /\/result/);
  assert.match(prompt, /Tuesday works/);
  assert.match(prompt, /Hi —/);
});

test("waitForMuseDraft polls until done", async () => {
  let calls = 0;
  const text = await waitForMuseDraft(
    async () => (++calls < 3 ? { ok: true, status: "pending" as const } : { ok: true, status: "done" as const, text: " Done. " }),
    { intervalMs: 1, sleep: async () => {} },
  );
  assert.equal(text, "Done.");
  assert.equal(calls, 3);
});

test("waitForMuseDraft surfaces errors", async () => {
  await assert.rejects(
    waitForMuseDraft(async () => ({ ok: false, error: "nope" }), { sleep: async () => {} }),
    /nope/,
  );
});
