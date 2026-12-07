import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mapThreads } from "./gmailMap.js";

let sqliteOk = false;
try {
  await import("node:sqlite");
  sqliteOk = true;
} catch {
  sqliteOk = false;
}

const skip = sqliteOk ? false : "node:sqlite is not in this Node";

test("the attachment_hashes table is added to a database made before it existed", { skip }, async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { MailDatabase } = await import("./mailDb.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-hash-old-"));
  const file = path.join(dir, "mail.sqlite");
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE people (email TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE messages (conversation_id TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (conversation_id, id));
      INSERT INTO meta (key, value) VALUES ('source', 'sqlite');`);
    old.close();

    const db = MailDatabase.open(file);
    try {
      assert.equal(db.isReady(), true, "existing rows survive the migration");
      assert.deepEqual(db.attachmentHashes(["m1"]), []);
      db.putAttachmentHash({ gmailMessageID: "m1", partKey: "0.1", sha256: "a".repeat(64), byteCount: 10, hashedAt: 1 });
      assert.equal(db.attachmentHashes(["m1"]).length, 1);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("attachment hashes round-trip, update in place, and are wiped by clear()", { skip }, async () => {
  const { MailDatabase } = await import("./mailDb.js");
  const db = MailDatabase.open(":memory:");
  try {
    const row = { gmailMessageID: "m1", partKey: "0.1", sha256: "a".repeat(64), byteCount: 2048, mimeType: "application/pdf", hashedAt: 5 };
    db.putAttachmentHash(row);
    db.putAttachmentHash({ ...row, partKey: "0.2", sha256: "b".repeat(64) });
    db.putAttachmentHash({ ...row, gmailMessageID: "m2" });
    assert.deepEqual(db.attachmentHashes(["m1"]).map((r) => r.partKey).sort(), ["0.1", "0.2"]);
    assert.deepEqual(db.attachmentHashes(["m1", "m2", "m1"]).length, 3);
    assert.deepEqual(db.attachmentHashes([]), []);
    assert.deepEqual(db.attachmentHashes(["nope"]), []);

    db.putAttachmentHash({ ...row, sha256: "c".repeat(64), hashedAt: 9 });
    const updated = db.attachmentHashes(["m1"]).find((r) => r.partKey === "0.1");
    assert.equal(updated?.sha256, "c".repeat(64));
    assert.equal(updated?.hashedAt, 9);
    assert.equal(updated?.mimeType, "application/pdf");
    assert.equal(db.attachmentHashes(["m1"]).length, 2, "same key is replaced, not duplicated");

    const many = Array.from({ length: 450 }, (_, i) => `bulk${i}`);
    db.putAttachmentHash({ ...row, gmailMessageID: "bulk449" });
    assert.equal(db.attachmentHashes(many).length, 1, "large id lists are chunked");

    db.clear();
    assert.deepEqual(db.attachmentHashes(["m1", "m2", "bulk449"]), []);
  } finally {
    db.close();
  }
});

test("the Gmail mapping keeps each attachment's MIME type and part id", () => {
  const part = (partId: string, filename: string, mimeType: string, attachmentId: string, size: number) => ({
    partId,
    mimeType,
    filename,
    headers: [{ name: "Content-Disposition", value: `attachment; filename="${filename}"` }],
    body: { attachmentId, size },
  });
  const mapped = mapThreads(
    [
      {
        id: "t1",
        messages: [
          {
            id: "m1",
            threadId: "t1",
            labelIds: ["INBOX"],
            internalDate: "1700000000000",
            payload: {
              mimeType: "multipart/mixed",
              headers: [
                { name: "From", value: "Maya <maya@x.com>" },
                { name: "To", value: "me@example.com" },
                { name: "Subject", value: "SOW" },
              ],
              parts: [
                { partId: "0", mimeType: "text/plain", body: { size: 2, data: "aGk" } },
                part("1", "SOW.pdf", "application/pdf", "ATT1", 2048),
                part("2", "SOW copy.pdf", "application/pdf", "ATT2", 2048),
              ],
            },
          },
        ],
      },
    ],
    "me@example.com",
    false,
  );
  const files = Object.values(mapped.messages)[0]![0]!.attachments;
  assert.deepEqual(
    files.map((f) => [f.filename, f.mimeType, f.partId, f.byteCount]),
    [
      ["SOW.pdf", "application/pdf", "1", 2048],
      ["SOW copy.pdf", "application/pdf", "2", 2048],
    ],
  );
});
