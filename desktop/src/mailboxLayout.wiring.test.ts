import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const srcRoot = join(dirname(fileURLToPath(import.meta.url)));

function read(rel: string) {
  return readFileSync(join(srcRoot, rel), "utf8");
}

test("layout mode is stored in app prefs and mirrored to ui settings", () => {
  assert.match(read("appPrefs.ts"), /layoutMode: LayoutMode/);
  assert.match(read("appPrefs.ts"), /layoutMode: "z8l\.layoutMode"/);
  assert.match(read("uiSettingsMirror.ts"), /z8l\.layoutMode/);
});

test("store keeps the list row when single pane returns to the list", () => {
  assert.match(read("store.ts"), /backToMailboxList/);
  assert.match(read("store.ts"), /storedSelectedID/);
  assert.match(read("store.ts"), /isMailboxListOnly/);
  assert.match(read("store.ts"), /if \(singlePaneLayout\(\)\) readingClosed = true/);
  assert.match(read("store.ts"), /singlePaneLayout\(\) && readingClosed/);
  assert.match(read("App.tsx"), /singlePaneBackTarget/);
});

test("the shell swaps list and thread in single pane", () => {
  assert.match(read("App.tsx"), /showSinglePaneList/);
  assert.match(read("App.tsx"), /showSinglePaneThread/);
  assert.match(read("App.tsx"), /is-single-pane/);
  assert.match(read("components/Sidebar.tsx"), /sidebar-toast-anchor/);
  assert.match(read("components/ActionToasts.tsx"), /sidebar-toast-anchor/);
  assert.match(read("components/ActionToasts.tsx"), /is-sidebar-dock/);
});

test("settings exposes three layout modes and pauses auto switch in single pane", () => {
  const settings = read("components/SettingsTheme.tsx");
  assert.match(settings, /id: "single"/);
  assert.match(settings, /layoutMode: option\.id/);
  assert.match(settings, /layout-single-help/);
  assert.match(settings, /layout-auto-switch.*is-paused/s);
  assert.match(settings, /layout-trigger-segment/);
  assert.match(settings, /layout-auto-switch-row/);
});

test("thread view shows a back control in single pane", () => {
  const thread = read("components/Thread.tsx");
  assert.match(thread, /thread-single-back-btn/);
  assert.match(thread, /backToMailboxList/);
  assert.match(thread, /mailboxBackLabel/);
});