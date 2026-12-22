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
