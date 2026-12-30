import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  largerSearchModelEnabled,
  localSearchEnabled,
  localSearchStatus,
  searchModelDirName,
  writeLargerSearchModel,
  writeLocalSearchEnabled,
} from "./localSearchFlag.js";

test("local search defaults on and can be turned off in local-search.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-flag-"));
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), true);
  assert.deepEqual(localSearchStatus({ userDataDir: dir, env: {} }), { enabled: true, locked: false });

  writeLocalSearchEnabled(dir, false);
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), false);
  writeLocalSearchEnabled(dir, true);
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), true);

  assert.equal(localSearchEnabled({ userDataDir: dir, env: { Z8L_LOCAL_SEARCH: "0" } }), false);
  assert.equal(localSearchStatus({ userDataDir: dir, env: { Z8L_LOCAL_SEARCH: "0" } }).locked, true);
  fs.writeFileSync(path.join(dir, "local-search.json"), JSON.stringify({ enabled: false }));
  assert.equal(localSearchEnabled({ userDataDir: dir, env: { Z8L_LOCAL_SEARCH: "1" } }), true);

  fs.writeFileSync(path.join(dir, "local-search.json"), "{nope");
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), true);
});

test("the Labs larger model defaults off and shares local-search.json without clobbering it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-flag-labs-"));
  assert.equal(largerSearchModelEnabled({ userDataDir: dir }), false);
  assert.equal(searchModelDirName(false), "bge-small-en-v1.5-q8");
  assert.equal(searchModelDirName(true), "bge-base-en-v1.5-q8");

  writeLargerSearchModel(dir, true);
  assert.equal(largerSearchModelEnabled({ userDataDir: dir }), true);
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), true);

  writeLocalSearchEnabled(dir, false);
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), false);
  assert.equal(largerSearchModelEnabled({ userDataDir: dir }), true);

  writeLargerSearchModel(dir, false);
  assert.equal(largerSearchModelEnabled({ userDataDir: dir }), false);
  assert.equal(localSearchEnabled({ userDataDir: dir, env: {} }), false);
});
