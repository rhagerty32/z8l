import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openWriteDb } from "./open.ts";
import { readState } from "./state.ts";

test("a corrupt search index is quarantined and rebuilt, not a crash loop", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-search-corrupt-"));
  const file = path.join(dir, "index-abc.sqlite");
  fs.writeFileSync(file, "garbage bytes, definitely not sqlite, padding padding padding");
  const db = openWriteDb(file, "me@x.com");
  try {
    assert.equal(readState(db, "account_id"), "me@x.com", "fresh index is stamped for the account");
    const quarantined = fs.readdirSync(dir).filter((name) => name.includes(".corrupt-"));
    assert.equal(quarantined.length, 1, "corrupt index kept aside with a timestamp");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("another account's index is not corruption and is left untouched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-search-account-"));
  const file = path.join(dir, "index-abc.sqlite");
  const db = openWriteDb(file, "me@x.com");
  db.close();
  try {
    assert.throws(() => openWriteDb(file, "other@x.com"), /another account/);
    assert.deepEqual(
      fs.readdirSync(dir).filter((name) => name.includes(".corrupt-")),
      [],
      "no quarantine for a healthy file",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
