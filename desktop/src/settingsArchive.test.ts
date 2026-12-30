import assert from "node:assert/strict";
import test from "node:test";
import { applyLocalSettings, clearLocalSettings, collectLocalSettings, type SettingsStorage } from "./settingsArchive.ts";

function memoryStorage(initial: Record<string, string> = {}): SettingsStorage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

test("collectLocalSettings keeps preferences and skips mail cache keys", () => {
  const storage = memoryStorage({
    "z8l-theme": "dark",
    "z8l.gmailLabels": "[]",
    "z8l.mailSearchRecent": "[]",
    other: "no",
  });
  assert.deepEqual(collectLocalSettings(storage), { "z8l-theme": "dark" });
});

test("applyLocalSettings replaces previous preferences", () => {
  const storage = memoryStorage({
    "z8l-theme": "dark",
    "z8l.gmailLabels": "[]",
  });
  applyLocalSettings({ "z8l-theme": "light", "z8l.waitingEnabled": "1" }, storage);
  assert.equal(storage.getItem("z8l-theme"), "light");
  assert.equal(storage.getItem("z8l.waitingEnabled"), "1");
  assert.equal(storage.getItem("z8l.gmailLabels"), "[]");
});

test("clearLocalSettings restores defaults without wiping contacts or consent", () => {
  const storage = memoryStorage({
    "z8l-theme": "light",
    "z8l.waitingEnabled": "0",
    "z8l-contact-notes": "{\"a@b.co\":{}}",
    "z8l.telemetryConsentVersion": "1",
    "z8l.gmailLabels": "[]",
  });
  clearLocalSettings(storage);
  assert.equal(storage.getItem("z8l-theme"), null);
  assert.equal(storage.getItem("z8l.waitingEnabled"), null);
  assert.equal(storage.getItem("z8l-contact-notes"), "{\"a@b.co\":{}}");
  assert.equal(storage.getItem("z8l.telemetryConsentVersion"), "1");
  assert.equal(storage.getItem("z8l.gmailLabels"), "[]");
});
