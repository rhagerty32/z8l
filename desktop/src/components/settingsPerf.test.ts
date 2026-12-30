import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

test("settings sections are code-split except General", () => {
  const settings = read("./Settings.tsx");
  assert.match(settings, /from "\.\/SettingsGeneral"/);
  assert.doesNotMatch(settings, /from "\.\/Settings(Theme|Integrations|Labels|Filters|Stats|Accounts)"/);
  const sections = read("./settingsSections.tsx");
  for (const name of ["SettingsTheme", "SettingsIntegrations", "SettingsLabels", "SettingsStats"]) {
    assert.match(sections, new RegExp(`lazyView\\(\\(\\) => import\\("\\./${name}"\\)`));
  }
});

test("settings modal keep-alive hides without marker classes and unmounts polling sections", () => {
  const modal = read("./SettingsModal.tsx");
  assert.match(modal, /settings-keepalive/);
  assert.match(modal, /settingsSection: "general" as const/);
  assert.match(modal, /Opening compares the live store again/);
  assert.match(modal, /aria-hidden=\{!open\}/);
  assert.match(modal, /role=\{open \? "dialog" : undefined\}/);
  assert.doesNotMatch(modal, /role="dialog"/);
  const host = read("./lazyViews.tsx");
  assert.match(host, /everOpened/);
  assert.match(host, /SettingsModalView\.preload\(\)/);
});

test("settings preload starts after first paint, not window load plus delay", () => {
  const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(main, /1500/);
  assert.match(main, /requestAnimationFrame/);
});
