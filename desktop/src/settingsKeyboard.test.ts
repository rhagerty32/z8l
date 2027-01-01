import assert from "node:assert/strict";
import test from "node:test";
import {
  requestSettingsTarget,
  resolveSettingsTarget,
  settingsEscapeAction,
  settingsFindId,
  settingsFindUnfold,
  settingsFindsMatching,
  settingsNavRowHighlight,
  settingsQueryMatches,
  getSettingsTarget,
  labsPageForTarget,
} from "./settingsKeyboard.ts";

test("escape backs out of a section, then a filter, then closes", () => {
  assert.equal(settingsEscapeAction({ query: "", inPane: true, nested: true }), "ignore");
  assert.equal(settingsEscapeAction({ query: "gen", inPane: true, nested: false }), "back-to-filter");
  assert.equal(settingsEscapeAction({ query: "", inPane: true, nested: false }), "back-to-filter");
  assert.equal(settingsEscapeAction({ query: "gen", inPane: false, nested: false }), "clear-query");
  assert.equal(settingsEscapeAction({ query: "  ", inPane: false, nested: false }), "close");
  assert.equal(settingsEscapeAction({ query: "", inPane: false, nested: false }), "close");
});

test("settings filter matches a section name or its keywords", () => {
  assert.equal(settingsQueryMatches("", "General", "notifications"), true);
  assert.equal(settingsQueryMatches("gen", "General", ""), true);
  assert.equal(settingsQueryMatches("Notif", "General", "notifications dock"), true);
  assert.equal(settingsQueryMatches("quiet hours", "Review Window", "reviewers delay quiet hours"), true);
  assert.equal(settingsQueryMatches("slack", "General", "notifications"), false);
  assert.equal(settingsQueryMatches("zebra", "Appearance", "theme color"), false);
  const doubleClick = settingsFindsMatching("double");
  assert.equal(doubleClick[0]?.label, "Double-click a thread");
  assert.equal(doubleClick[0]?.section, "threadlist");
  assert.equal(settingsFindId(doubleClick[0]?.label ?? ""), "double-click-a-thread");
  const middleClick = settingsFindsMatching("middle");
  assert.equal(middleClick[0]?.label, "Middle-click a thread");
  assert.equal(middleClick[0]?.section, "threadlist");
  assert.equal(settingsFindId(middleClick[0]?.label ?? ""), "middle-click-a-thread");
  assert.equal(settingsFindsMatching("forums")[0]?.label, "Inbox sort");
  assert.equal(settingsFindsMatching("unified inbox")[0]?.label, "Fold hidden categories into Inbox");
  assert.equal(settingsFindsMatching("unified inbox")[0]?.section, "sidebar");
  assert.equal(settingsFindsMatching("quiet")[0]?.label, "Quiet hours");
  assert.equal(settingsFindsMatching("teammates").length, 0);
  assert.equal(settingsFindsMatching("apple intelligence")[0]?.section, "labs");
  assert.equal(settingsFindsMatching("chatgpt plan")[0]?.section, "ai");
  assert.equal(settingsFindsMatching("api keys")[0]?.section, "ai");
  assert.equal(settingsFindsMatching("otp")[0]?.label, "Sign-in codes");
  assert.equal(settingsFindsMatching("attachment preview")[0]?.label, "Composer during preview");
  assert.equal(settingsFindsMatching("downloads")[0]?.section, "accounts");
  assert.equal(settingsFindsMatching("export")[0]?.label, "Import/export settings");
  assert.equal(settingsFindsMatching("export")[0]?.section, "accounts");
  assert.equal(settingsFindsMatching("github")[0]?.label, "Updates");
  assert.equal(settingsFindsMatching("github")[0]?.section, "general");
  assert.equal(settingsFindsMatching("updates")[0]?.label, "Updates");
  assert.equal(settingsFindsMatching("updates")[0]?.section, "general");
  assert.equal(settingsFindsMatching("auto-fill")[0]?.section, "labs");
  assert.equal(settingsFindsMatching("auto-fill")[0]?.label, "On-device AI");
  assert.equal(settingsFindsMatching("dark mode")[0]?.label, "Color mode");
  assert.equal(settingsFindsMatching("signature")[0]?.section, "compose");
  assert.equal(settingsFindsMatching("short")[0]?.label, "Send shortcut");
  assert.equal(settingsFindsMatching("short")[0]?.section, "compose");
  assert.equal(settingsFindsMatching("integrations").length > 0, true);
  assert.equal(settingsFindsMatching("recovery")[0]?.label, "Sync plugin keys");
  assert.equal(settingsFindsMatching("recovery")[0]?.section, "labs");
  assert.equal(settingsFindsMatching("forwarding")[0]?.section, "filters");
  // Labs search targets drill into their own page inside Labs.
  assert.equal(labsPageForTarget("on-device-ai"), "ai");
  assert.equal(labsPageForTarget("larger-search-model"), "search");
  assert.equal(labsPageForTarget("sync-plugin-keys"), "keys");
  assert.equal(labsPageForTarget("composer-during-preview"), "composer");
  assert.equal(labsPageForTarget("notifications"), null);
  assert.equal(labsPageForTarget(null), null);
  assert.equal(settingsFindsMatching("auto-forward")[0]?.section, "filters");
});

test("a settings target id opens that row, and an old id follows the rename", () => {
  assert.equal(resolveSettingsTarget("quiet-hours")?.label, "Quiet hours");
  assert.equal(resolveSettingsTarget("quiet-hours")?.section, "review");
  assert.equal(resolveSettingsTarget("slash")?.label, "Slash commands");
  assert.equal(resolveSettingsTarget("slash")?.section, "compose");
  assert.equal(resolveSettingsTarget("team"), null);
  assert.equal(resolveSettingsTarget("settings")?.label, "Import/export settings");
  assert.equal(resolveSettingsTarget("settings")?.section, "accounts");
  assert.equal(resolveSettingsTarget("no-such-row"), null);
  assert.equal(settingsFindUnfold(resolveSettingsTarget("muted-threads")!), "muted-threads");
  assert.equal(settingsFindUnfold(resolveSettingsTarget("quiet-hours")!), null);
  requestSettingsTarget("slash");
  assert.equal(getSettingsTarget(), "slash-commands");
  requestSettingsTarget(null);
  assert.equal(getSettingsTarget(), null);
});

test("settings nav fills one row: cursor wins over the open section", () => {
  // Labs open, cursor resting on General: only General fills (the old
  // double-highlight showed both at the same weight).
  assert.equal(settingsNavRowHighlight("labs", "labs", "general"), null);
  assert.equal(settingsNavRowHighlight("general", "labs", "general"), "selected");
  // Cursor on the open section, or no section cursor: the open section fills.
  assert.equal(settingsNavRowHighlight("labs", "labs", "labs"), "both");
  assert.equal(settingsNavRowHighlight("labs", "labs", null), "active");
  assert.equal(settingsNavRowHighlight("labs", "labs", "close"), "active");
  assert.equal(settingsNavRowHighlight("general", "labs", null), null);
});
