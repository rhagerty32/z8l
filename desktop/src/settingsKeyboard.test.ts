import assert from "node:assert/strict";
import test from "node:test";
import { settingsEscapeAction, settingsFindId, settingsFindsMatching, settingsQueryMatches } from "./settingsKeyboard.ts";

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
  assert.equal(settingsFindsMatching("teammates")[0]?.section, "reading");
  assert.equal(settingsFindsMatching("apple intelligence")[0]?.section, "compose");
  assert.equal(settingsFindsMatching("otp")[0]?.label, "Sign-in codes");
  assert.equal(settingsFindsMatching("attachment preview")[0]?.label, "Composer during preview");
  assert.equal(settingsFindsMatching("downloads")[0]?.section, "accounts");
  assert.equal(settingsFindsMatching("github")[0]?.label, "Updates");
  assert.equal(settingsFindsMatching("github")[0]?.section, "general");
  assert.equal(settingsFindsMatching("updates")[0]?.label, "Updates");
  assert.equal(settingsFindsMatching("updates")[0]?.section, "general");
  assert.equal(settingsFindsMatching("auto-fill")[0]?.section, "compose");
  assert.equal(settingsFindsMatching("auto-fill")[0]?.label, "Apple Intelligence");
  assert.equal(settingsFindsMatching("dark mode")[0]?.label, "Color mode");
  assert.equal(settingsFindsMatching("signature")[0]?.section, "compose");
  assert.equal(settingsFindsMatching("integrations").length > 0, true);
});
