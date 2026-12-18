import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assignBundledEnv, collectBundledPublicConfig, writeReleaseBundle } from "./bundledConfig.js";

const PUBLIC_FILE = [
  "Z8L_SUPABASE_URL=https://example.supabase.co",
  "Z8L_SUPABASE_ANON_KEY=anon-public",
  "SLACK_CLIENT_ID=123.456",
  "LINEAR_CLIENT_ID=linear-id",
].join("\n");

test("a release keeps the public app identity and drops passwords", () => {
  const values = collectBundledPublicConfig(
    {
      GOOGLE_CLIENT_ID: "from-env.apps.googleusercontent.com",
      SLACK_CLIENT_SECRET: "nope",
      GOOGLE_PICKER_API_KEY: "picker-key",
    },
    [
      "GOOGLE_CLIENT_SECRET=from-file",
      "GOOGLE_CLIENT_ID=from-file.apps.googleusercontent.com",
      "SCHEDULE_INGEST_KEY=secret",
      "# comment",
      PUBLIC_FILE,
    ].join("\n"),
  );
  assert.deepEqual(values, {
    GOOGLE_CLIENT_ID: "from-env.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "from-file",
    Z8L_SUPABASE_URL: "https://example.supabase.co",
    Z8L_SUPABASE_ANON_KEY: "anon-public",
    SLACK_CLIENT_ID: "123.456",
    LINEAR_CLIENT_ID: "linear-id",
    GOOGLE_PICKER_API_KEY: "picker-key",
  });
});

test("placeholder client ids are not shipped", () => {
  const values = collectBundledPublicConfig(
    {},
    "GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com\nSLACK_CLIENT_SECRET=real-secret\nGOOGLE_PICKER_API_KEY=YOUR_PICKER_API_KEY\n",
  );
  assert.deepEqual(values, {});
});

test("bundled config fills only missing keys", () => {
  const env: NodeJS.ProcessEnv = { GOOGLE_CLIENT_ID: "already" };
  assignBundledEnv(
    env,
    JSON.stringify({
      GOOGLE_CLIENT_ID: "baked.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "baked-secret",
      SLACK_CLIENT_ID: "slack-id",
    }),
  );
  assert.equal(env.GOOGLE_CLIENT_ID, "already");
  assert.equal(env.GOOGLE_CLIENT_SECRET, "baked-secret");
  assert.equal(env.SLACK_CLIENT_ID, "slack-id");
});

test("a release without a client id does not write a bundle", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-bundle-"));
  const result = writeReleaseBundle(root, {});
  assert.equal(result.ok, false);
  assert.equal(fs.existsSync(path.join(root, "electron-dist", "bundled-config.json")), false);
});

test("a local .env is baked into the release bundle", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-bundle-"));
  fs.writeFileSync(
    path.join(root, ".env"),
    `GOOGLE_CLIENT_ID=local.apps.googleusercontent.com\nGOOGLE_CLIENT_SECRET=local-secret\nSLACK_CLIENT_SECRET=nope\nSCHEDULE_INGEST_KEY=secret\n${PUBLIC_FILE}\n`,
  );
  const result = writeReleaseBundle(root, {});
  assert.equal(result.ok, true);
  const written = JSON.parse(fs.readFileSync(path.join(root, "electron-dist", "bundled-config.json"), "utf8")) as {
    GOOGLE_CLIENT_ID: string;
    SLACK_CLIENT_SECRET?: string;
    SCHEDULE_INGEST_KEY?: string;
    SLACK_CLIENT_ID: string;
  };
  assert.equal(written.GOOGLE_CLIENT_ID, "local.apps.googleusercontent.com");
  assert.equal(written.SLACK_CLIENT_ID, "123.456");
  assert.equal(written.SLACK_CLIENT_SECRET, undefined);
  assert.equal(written.SCHEDULE_INGEST_KEY, undefined);
});
