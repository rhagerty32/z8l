import assert from "node:assert/strict";
import test from "node:test";
import {
  SETTINGS_ARCHIVE_KIND,
  buildSettingsArchive,
  parseSettingsArchive,
  serializeSettingsArchive,
  settingsJsonFilename,
} from "./settingsArchive.js";

test("a settings archive keeps preferences and drops plugin keys", () => {
  const archive = buildSettingsArchive({
    uiSettings: {
      "z8l-theme": "dark",
      "z8l.integrations": JSON.stringify({
        grokBot: { enabled: true, postUrl: "https://example.test/hook", key: "secret" },
      }),
      "z8l.mailSearchRecent": "[]",
      "not-z8l": "no",
    },
    shortcuts: { version: 1, bindings: { archive: { key: "e" } }, labels: {} },
    appIcon: "dark",
    contactOverrides: { "a@example.com": { name: "Ada" } },
    contactNotes: { "a@example.com": { text: "Prefers morning", updatedAt: 1 } },
    exportedAt: "2026-12-26T00:00:00.000Z",
  });
  assert.equal(archive.kind, SETTINGS_ARCHIVE_KIND);
  assert.equal(archive.uiSettings["z8l-theme"], "dark");
  assert.equal(archive.uiSettings["z8l.mailSearchRecent"], undefined);
  assert.equal(JSON.parse(archive.uiSettings["z8l.integrations"] ?? "{}").grokBot.key, "");
  assert.equal(archive.shortcuts?.bindings.archive?.key, "e");
  assert.equal(archive.appIcon, "dark");
  assert.equal((archive.contactOverrides["a@example.com"] as { name?: string }).name, "Ada");
});

test("parseSettingsArchive round-trips a written file", () => {
  const written = serializeSettingsArchive(
    buildSettingsArchive({
      uiSettings: { "z8l-theme": "light" },
      appIcon: "system",
      exportedAt: "2026-12-26T00:00:00.000Z",
    }),
  );
  const parsed = parseSettingsArchive(written);
  assert.equal(parsed.uiSettings["z8l-theme"], "light");
  assert.equal(parsed.appIcon, "system");
});

test("settingsJsonFilename is dated in local time", () => {
  assert.equal(settingsJsonFilename(new Date(2026, 11, 30)), "z8l-settings-2026-12-30.json");
  assert.equal(settingsJsonFilename(new Date(2027, 0, 5)), "z8l-settings-2027-01-05.json");
});

test("parseSettingsArchive rejects junk and the wrong kind", () => {
  assert.throws(() => parseSettingsArchive("not json"), /not a z8l settings file/);
  assert.throws(() => parseSettingsArchive(JSON.stringify({ kind: "other", version: 1 })), /not a z8l settings file/);
  assert.throws(
    () => parseSettingsArchive(JSON.stringify({ kind: SETTINGS_ARCHIVE_KIND, version: 99 })),
    /cannot read/,
  );
});
