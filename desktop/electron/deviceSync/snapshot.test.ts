import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { buildSettingsJson, exportSnapshot, isStrippedMetaKey } from "./snapshot.js";

test("secret-shaped meta keys are stripped, mail state keys kept", () => {
  for (const key of ["catchUpTokens", "oauthToken", "apiKey", "installId", "telemetryId", "client_secret"]) {
    assert.equal(isStrippedMetaKey(key), true, key);
  }
  for (const key of ["account", "historyID", "gmailLabels", "conversationOrder", "labelCounts"]) {
    assert.equal(isStrippedMetaKey(key), false, key);
  }
});

test("settings.json strips plugin secrets and local paths", () => {
  const prefs = {
    appIcon: "dark",
    appIconWritten: "/Applications/z8l.app|0.1.33|dark",
    downloadDir: "/Users/ryan/Downloads",
    window: { x: 10, y: 10 },
    shortcuts: { archive: "e" },
    uiSettings: {
      "z8l.theme": "midnight",
      "z8l.integrations": JSON.stringify({
        grokBot: { key: "sk-secret", enabled: true },
        muse: { key: "muse_secret" },
      }),
    },
  };
  const text = buildSettingsJson(prefs);
  assert.ok(!text.includes("sk-secret"));
  assert.ok(!text.includes("muse_secret"));
  assert.ok(!text.includes("/Users/ryan"));
  const parsed = JSON.parse(text) as Record<string, unknown>;
  assert.equal(parsed.appIcon, "dark");
  assert.deepEqual(parsed.shortcuts, { archive: "e" });
  assert.equal((parsed.uiSettings as Record<string, string>)["z8l.theme"], "midnight");
});

test("exportSnapshot copies mail.sqlite stripped, plus settings, notes, blobs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-snapshot-"));
  const mailDbPath = path.join(dir, "mail.sqlite");
  const db = new DatabaseSync(mailDbPath);
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE messages (conversation_id TEXT, id TEXT, pos INTEGER, json TEXT);
    INSERT INTO meta VALUES ('historyID', '12345');
    INSERT INTO meta VALUES ('account', '{"email":"ryan@example.com"}');
    INSERT INTO meta VALUES ('catchUpTokens', '{"inbox":"page-token"}');
    INSERT INTO meta VALUES ('oauthToken', 'ya29.secret');
    INSERT INTO messages VALUES ('c1', 'm1', 0, '{}');
    INSERT INTO messages VALUES ('c1', 'm2', 1, '{}');
  `);
  db.close();

  const blobsDir = path.join(dir, "blobs");
  fs.mkdirSync(blobsDir);
  const blobName = `${"a".repeat(64)}.png`;
  fs.writeFileSync(path.join(blobsDir, blobName), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(blobsDir, "not-a-blob.txt"), "junk");

  const prefsPath = path.join(dir, "prefs.json");
  fs.writeFileSync(prefsPath, JSON.stringify({ uiSettings: { "z8l.theme": "dark" } }));
  const contactNotesPath = path.join(dir, "contact-notes.json");
  fs.writeFileSync(
    contactNotesPath,
    JSON.stringify({ "a@example.com": { text: "met at conf", updatedAt: 5 } }),
  );

  const snapshot = exportSnapshot({
    mailDbPath,
    blobsDir,
    prefsPath,
    contactNotesPath,
    stagingParent: dir,
  });
  try {
    assert.equal(snapshot.emailCount, 2);
    assert.equal(snapshot.historyId, "12345");
    assert.deepEqual(
      snapshot.files.map((f) => f.name),
      ["mail.sqlite", "settings.json", "contact-notes.json", `blobs/${"a".repeat(64)}`],
    );
    const copy = new DatabaseSync(snapshot.files[0]!.path, { readOnly: true });
    const keys = (copy.prepare("SELECT key FROM meta ORDER BY key").all() as { key: string }[]).map(
      (row) => row.key,
    );
    copy.close();
    assert.deepEqual(keys, ["account", "historyID"]);
    // Stripped values do not linger anywhere in the file bytes.
    const bytes = fs.readFileSync(snapshot.files[0]!.path);
    assert.ok(!bytes.includes(Buffer.from("ya29.secret")));
    assert.ok(!bytes.includes(Buffer.from("page-token")));
  } finally {
    snapshot.cleanup();
  }
  assert.equal(fs.existsSync(snapshot.dir), false);
});
