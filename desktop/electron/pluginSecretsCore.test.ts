import assert from "node:assert/strict";
import test from "node:test";
import { extractIntegrationsSecrets, stripIntegrationsSecrets, stripUiSettingsSecrets } from "./pluginSecretsCore.js";

const RAW = JSON.stringify({
  grokBot: { enabled: true, postUrl: "https://example.test/hook", key: "grok-secret" },
  muse: { enabled: true, watchUrl: "https://example.test/watch", jobsUrl: "https://example.test/jobs", ackUrl: "https://example.test/ack", key: "muse-secret" },
});

test("plugin keys come out of the saved integrations blob", () => {
  assert.deepEqual(extractIntegrationsSecrets(RAW), { grokKey: "grok-secret", museKey: "muse-secret" });
});

test("the saved integrations blob keeps settings and drops keys", () => {
  const stripped = JSON.parse(stripIntegrationsSecrets(RAW)) as {
    grokBot: { enabled: boolean; postUrl: string; key: string };
    muse: { key: string; jobsUrl: string };
  };
  assert.equal(stripped.grokBot.enabled, true);
  assert.equal(stripped.grokBot.postUrl, "https://example.test/hook");
  assert.equal(stripped.grokBot.key, "");
  assert.equal(stripped.muse.jobsUrl, "https://example.test/jobs");
  assert.equal(stripped.muse.key, "");
});

test("ui settings strip plugin keys and leave other values", () => {
  const next = stripUiSettingsSecrets({ "z8l.integrations": RAW, "z8l-theme": "dark" });
  assert.equal(next["z8l-theme"], "dark");
  assert.equal(extractIntegrationsSecrets(next["z8l.integrations"]).grokKey, "");
});
