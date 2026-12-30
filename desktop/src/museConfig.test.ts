import assert from "node:assert/strict";
import test from "node:test";
import { migrateMuseConfig, museConfigured, museSetupMessage } from "./museConfig.ts";
import { runMuseTest } from "./museTest.ts";

const READY = {
  enabled: true,
  watchUrl: "https://abc.supabase.co/functions/v1/muse-inbox/watch/tok",
  jobsUrl: "https://abc.supabase.co/functions/v1/muse-inbox/jobs",
  ackUrl: "https://abc.supabase.co/functions/v1/muse-inbox/ack",
  key: "muse_secret",
};

test("migration keeps a complete inbox and drops junk", () => {
  assert.deepEqual(migrateMuseConfig(READY), READY);
  assert.deepEqual(migrateMuseConfig(undefined), { enabled: false, watchUrl: "", jobsUrl: "", ackUrl: "", key: "" });
  assert.equal(museConfigured(READY), true);
  assert.equal(museConfigured({ ...READY, key: "" }), false);
});

test("setup message includes the watch URL and tells Muse not to send mail", () => {
  const message = museSetupMessage(READY);
  assert.match(message, /Watch URL: https:\/\/abc\.supabase\.co\/functions\/v1\/muse-inbox\/watch\/tok/);
  assert.match(message, /Key: muse_secret/);
  assert.match(message, /Never send/);
  assert.match(message, /Do not put the key in the hook script/);
  assert.doesNotMatch(message, /muse-summary/);
  assert.doesNotMatch(message, /composer-draft/);
  assert.doesNotMatch(message, /partial_text/);
});

test("test send posts a test job and never puts the key in the result", async () => {
  const seen: unknown[] = [];
  const state = await runMuseTest(
    {
      musePost: async (payload) => {
        seen.push(payload);
        return { ok: true, status: 200 };
      },
    },
    READY,
  );
  assert.equal(state.phase, "ok");
  assert.deepEqual(seen, [{ jobsUrl: READY.jobsUrl, key: READY.key, kind: "test" }]);
  assert.equal(JSON.stringify(state).includes("muse_secret"), false);
});
