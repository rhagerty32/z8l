import assert from "node:assert/strict";
import test from "node:test";
import {
  previewMouseDownFocuses,
  previewOwnsKey,
  previewTrapsTab,
  shouldRestorePreviewFocus,
} from "./previewDock.ts";

test("modal preview owns every key; docked preview only keys aimed inside it", () => {
  assert.equal(previewOwnsKey(false, true), true);
  assert.equal(previewOwnsKey(false, false), true);
  assert.equal(previewOwnsKey(true, true), true);
  // Focus in the composer: Esc/find/arrows act as if no preview were open.
  assert.equal(previewOwnsKey(true, false), false);
});

test("only the modal traps Tab", () => {
  assert.equal(previewTrapsTab(false), true);
  assert.equal(previewTrapsTab(true), false);
});

test("closing restores focus to the opener, unless drafting in the composer", () => {
  assert.equal(shouldRestorePreviewFocus(false, false, false), true);
  assert.equal(shouldRestorePreviewFocus(true, true, false), true);
  assert.equal(shouldRestorePreviewFocus(true, false, true), true);
  // Clicked into the composer to draft, then closed the preview: keep focus.
  assert.equal(shouldRestorePreviewFocus(true, false, false), false);
});

test("clicking the docked preview focuses it, interactive targets keep their behavior", () => {
  assert.equal(previewMouseDownFocuses(false), true);
  assert.equal(previewMouseDownFocuses(true), false);
});
