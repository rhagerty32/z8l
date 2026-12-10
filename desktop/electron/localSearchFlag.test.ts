import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localSearchEnabled } from "./localSearchFlag.js";

test("local search: on in dev, off in packaged builds unless opted in", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-flag-"));
  assert.equal(localSearchEnabled({ isPackaged: false, userDataDir: dir, env: {} }), true);
  assert.equal(localSearchEnabled({ isPackaged: true, userDataDir: dir, env: {} }), false);
  assert.equal(localSearchEnabled({ isPackaged: true, userDataDir: dir, env: { Z8L_LOCAL_SEARCH: "1" } }), true);
  assert.equal(localSearchEnabled({ isPackaged: false, userDataDir: dir, env: { Z8L_LOCAL_SEARCH: "0" } }), false);
  fs.writeFileSync(path.join(dir, "local-search.json"), JSON.stringify({ enabled: true }));
  assert.equal(localSearchEnabled({ isPackaged: true, userDataDir: dir, env: {} }), true);
  fs.writeFileSync(path.join(dir, "local-search.json"), "{nope");
  assert.equal(localSearchEnabled({ isPackaged: true, userDataDir: dir, env: {} }), false);
});
