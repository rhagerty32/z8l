import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("Cmd+R runs an incremental mail check, and Settings plus the palette keep full resync", () => {
  const app = read("./App.tsx");
  const refresh = app.slice(app.indexOf('eventMatchesShortcut(e, "refresh")'), app.indexOf('eventMatchesShortcut(e, "refresh")') + 280);
  assert.match(refresh, /actions\(\)\.checkMail\("all"\)/);
  assert.doesNotMatch(refresh, /actions\(\)\.resync\(\)/);

  const settings = read("./components/SettingsAccounts.tsx");
  assert.match(settings, /actions\(\)\.resync\(\)/);
  const palette = read("./components/CommandPalette.tsx");
  assert.match(palette, /id: "refresh"[\s\S]*run: \(\) => void actions\(\)\.resync\(\)/);

  const store = read("./store.ts");
  assert.match(store, /const REFRESH_TOAST_MIN_MS = 280;/);
  assert.match(store, /deltaNeedsFullApplyRule/);
  assert.match(store, /overlayPendingSendMail\(/);
});

test("wake, unlock, online, and focus-while-syncing all ask for a mail check", () => {
  const main = read("../electron/main.ts");
  assert.match(main, /bindMailWake\(/);
  assert.match(main, /powerMonitor/);
  assert.match(main, /syncWorker\.poll\("focus"\)/);
  assert.match(main, /z8l:network-online/);
  assert.match(main, /reconnectPush\(\)/);

  const worker = read("../electron/syncWorker.ts");
  assert.match(worker, /decidePoll\(/);
  assert.match(worker, /this\.pollQueued = true/);
  assert.match(worker, /reconnectIfNeeded/);
  assert.match(worker, /incrementalSyncWork\(/);
  assert.match(worker, /work\.restartCatchUp/);
  assert.match(worker, /void this\.refreshSentHead\(\)/);
  assert.match(worker, /warmNewInboxBodies/);
  assert.doesNotMatch(worker, /FALLBACK_POLL_WITH_PUSH_MS/);
});

test("incremental checkMail emits deltas instead of a full snapshot", () => {
  const worker = read("../electron/syncWorker.ts");
  const checkMail = worker.slice(worker.indexOf("async checkMail()"), worker.indexOf("async checkMail()") + 220);
  assert.match(checkMail, /queueSync\("automatic", true\)/);
  assert.doesNotMatch(checkMail, /z8l:snapshot/);
  const syncPart = worker.slice(worker.indexOf("async syncPart("), worker.indexOf("async persistFork"));
  assert.match(syncPart, /if \(part === "all"\) \{\s*await this\.queueSync\("automatic", true\);\s*return;/);
});
