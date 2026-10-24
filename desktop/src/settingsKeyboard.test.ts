import assert from "node:assert/strict";
import test from "node:test";
import { settingsEscapeAction, settingsQueryMatches } from "./settingsKeyboard.ts";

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
});
