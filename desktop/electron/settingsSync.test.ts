import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { lastWriteWins, mergeListValues } from "./settingsSyncCore.js";
import { SettingsSync } from "./settingsSync.js";
import type { SettingsCloud } from "./settingsCloud.js";

test("engine conflict and list merge match the client rules", () => {
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T11:00:00Z", device: "mac", dirty: true }, { updated_at: "2026-12-22T12:00:00Z", updated_by_device: "ios" }), "cloud");
  const merged = mergeListValues(
    { items: [{ id: "a@example.com" }], removed: [] },
    { items: [{ id: "b@example.com" }], removed: [] },
  );
  assert.deepEqual(merged.items.map((item) => item.id).sort(), ["a@example.com", "b@example.com"]);
});

test("pull runs before push and a newer cloud row is applied", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-settings-sync-"));
  const pushed: unknown[] = [];
  const remote: { settings: unknown[]; plugins: unknown[] }[] = [];
  const cloud = {
    configured: () => true,
    signedIn: () => true,
    reset() {},
    async userId() {
      return "11111111-2222-4333-8444-555555555555";
    },
    async pullSettings() {
      return [
        {
          scope: "global",
          setting_key: "display.density",
          value: "comfortable",
          updated_at: "2026-12-22T12:00:00Z",
          updated_by_device: "ios",
          deleted: false,
          server_updated_at: "2026-12-22T12:00:01Z",
        },
      ];
    },
    async pullPlugins() {
      return [];
    },
    async pushSettings(rows: unknown[]) {
      pushed.push(...rows);
    },
    async pushPlugins() {},
  } as unknown as SettingsCloud;

  const sync = new SettingsSync({
    cloud,
    statePath: path.join(dir, "settings-sync-state.json"),
    account: () => "me@gmail.com",
    deviceId: () => "mac-1",
    nowIso: () => "2026-12-22T11:00:00Z",
    onRemote: (payload) => remote.push(payload),
  });
  sync.localChanged({
    accountEmail: "me@gmail.com",
    reason: "edit",
    settings: [{ scope: "global", setting_key: "display.density", value: "compact" }],
    plugins: [],
  });
  await sync.syncNow();
  assert.equal(remote.length, 1);
  assert.equal((remote[0].settings[0] as { value: string }).value, "comfortable");
  assert.equal(pushed.length, 0);
  sync.stop();
});

function syncHarness(over: { pull?: () => Promise<unknown[]>; push?: (rows: unknown[]) => Promise<void> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-settings-sync-"));
  const pushed: Record<string, unknown>[] = [];
  let account = "me@gmail.com";
  let now = "2026-12-22T11:00:00Z";
  const cloud = {
    configured: () => true,
    signedIn: () => true,
    reset() {},
    async userId() { return "user-1"; },
    async pullSettings() { return over.pull ? over.pull() : []; },
    async pullPlugins() { return []; },
    async pushSettings(rows: unknown[]) {
      if (over.push) return over.push(rows);
      pushed.push(...(rows as Record<string, unknown>[]));
    },
    async pushPlugins() {},
  } as unknown as SettingsCloud;
  const sync = new SettingsSync({
    cloud,
    statePath: path.join(dir, "state.json"),
    account: () => account,
    deviceId: () => "mac-1",
    nowIso: () => now,
    onRemote: () => {},
  });
  return {
    sync, pushed,
    setAccount: (a: string) => { account = a; },
    setNow: (n: string) => { now = n; },
  };
}

const payload = (density: string, theme: string, reason: "edit" | "snapshot", accountEmail = "me@gmail.com") => ({
  accountEmail,
  reason,
  settings: [
    { scope: "global", setting_key: "display.density", value: density },
    { scope: "global", setting_key: "appearance.theme_mode", value: theme },
  ],
  plugins: [],
});

test("an edit marks only the changed key dirty, not every setting", async () => {
  const h = syncHarness();
  h.sync.localChanged(payload("compact", "dark", "snapshot"));
  await h.sync.syncNow(); // first sync done
  h.pushed.length = 0;
  h.setNow("2026-12-22T12:00:00Z");
  h.sync.localChanged(payload("compact", "light", "edit")); // only theme changed
  assert.equal(h.sync.status().dirty, 1);
  await h.sync.syncNow();
  assert.deepEqual(h.pushed.map((r) => r.setting_key), ["appearance.theme_mode"]);
  h.sync.stop();
});

test("switching accounts resets cursors and dirty state", async () => {
  const h = syncHarness();
  h.sync.localChanged(payload("compact", "dark", "snapshot"));
  h.setNow("2026-12-22T12:00:00Z");
  h.sync.localChanged(payload("comfortable", "dark", "edit"));
  assert.equal(h.sync.status().dirty, 1);
  h.setAccount("other@gmail.com");
  h.sync.localChanged(payload("compact", "dark", "snapshot", "other@gmail.com"));
  assert.equal(h.sync.status().dirty, 0, "old account's dirty keys do not upload to the new one");
  assert.equal(h.sync.status().firstSyncDone, false);
  // A stale payload for the old account is ignored.
  h.sync.localChanged(payload("comfortable", "light", "edit", "me@gmail.com"));
  assert.equal(h.sync.status().dirty, 0);
  h.sync.stop();
});

test("a failed push does not advance the pull cursor", async () => {
  let failPush = true;
  const row = {
    scope: "global", setting_key: "display.density", value: "comfortable",
    updated_at: "2026-12-22T12:00:00Z", updated_by_device: "ios", deleted: false,
    server_updated_at: "2026-12-22T12:00:01Z",
  };
  const h = syncHarness({
    pull: async () => [row],
    push: async () => { if (failPush) throw new Error("offline"); },
  });
  h.sync.localChanged(payload("compact", "dark", "snapshot"));
  await h.sync.syncNow();
  assert.equal(h.sync.snapshotState().cursorSettings, "", "cursor waits for a successful sync");
  failPush = false;
  await h.sync.syncNow();
  assert.equal(h.sync.snapshotState().cursorSettings, "2026-12-22T12:00:01Z");
  h.sync.stop();
});
