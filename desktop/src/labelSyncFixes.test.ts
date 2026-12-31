import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/** Wiring guards for the label Gmail-sync fixes (behavior lives in unit tests). */
function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("label color syncs through IPC with rollback and toast", () => {
  const store = source("./store.ts");
  assert.match(store, /api\.setUserLabelColor\(id, next\)/);
  assert.match(store, /pendingLabelColors\.set/);
  assert.match(store, /Couldn’t save the label color to Gmail/);
  assert.match(source("./desktopApi.ts"), /setUserLabelColor\?:/);
  assert.match(source("../electron/preload.cjs"), /z8l:set-user-label-color/);
  assert.match(source("../electron/main.ts"), /z8l:set-user-label-color/);
  assert.match(source("../electron/syncWorker.ts"), /async setUserLabelColor/);
});

test("rename cascade restores only failed labels; mutations guard account switches", () => {
  const store = source("./store.ts");
  assert.match(store, /Restore only the failed and not-yet-renamed labels/);
  assert.match(store, /labelAccountGen/);
  const worker = source("../electron/syncWorker.ts");
  assert.match(worker, /overlayPendingLabels/);
  assert.match(worker, /externallyDeletedLabelIDs/);
  assert.match(worker, /noteLabelMutationError/);
});

test("renderer label storage is account-scoped", () => {
  const storage = source("./labelStorage.ts");
  assert.match(storage, /scopedStorageKey/);
  assert.match(storage, /ACCOUNT_SCOPED_LABEL_KEYS/);
  const store = source("./store.ts");
  assert.match(store, /claimLegacyStorage\(key\)/);
});
