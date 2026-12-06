import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowReplyFieldFocus,
  noteThreadOpened,
  replyFocusShouldStick,
  shouldFocusReplyOnButtonClick,
  threadJustOpened,
} from "./replyFocus.ts";

describe("reply field focus", () => {
  it("a thread click does not keep a programmatic focus", () => {
    noteThreadOpened(1_000);
    assert.equal(threadJustOpened(1_200), true);
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: false, fromTab: false, now: 1_200 }),
      false,
    );
  });

  it("clicking the field, tabbing in, or an armed shortcut keeps the caret", () => {
    noteThreadOpened(1_000);
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: true, fromTab: false, now: 1_100 }),
      true,
    );
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: false, fromTab: true, now: 1_100 }),
      true,
    );
    allowReplyFieldFocus();
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: false, fromTab: false, now: 1_100 }),
      true,
    );
  });

  it("opening another thread clears a previous arm", () => {
    allowReplyFieldFocus();
    noteThreadOpened(5_000);
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: false, fromTab: false, now: 5_100 }),
      false,
    );
  });

  it("after the open window, focus stays where it was asked to go", () => {
    noteThreadOpened(1_000);
    assert.equal(threadJustOpened(1_600), false);
    assert.equal(
      replyFocusShouldStick({ dock: "reply", fromPointer: false, fromTab: false, now: 1_600 }),
      true,
    );
  });

  it("a new message may focus its editor", () => {
    noteThreadOpened(1_000);
    assert.equal(
      replyFocusShouldStick({ dock: "new", fromPointer: false, fromTab: false, now: 1_100 }),
      true,
    );
  });

  it("a button with no shortcut focuses the field; a hotkey button does not", () => {
    const hotkeys = new Set(["formatBold", "send"]);
    const hasHotkey = (id: string) => hotkeys.has(id);
    assert.equal(
      shouldFocusReplyOnButtonClick(
        { disabled: false, shortcutId: null, popup: null, ignored: false },
        hasHotkey,
      ),
      true,
    );
    assert.equal(
      shouldFocusReplyOnButtonClick(
        { disabled: false, shortcutId: "formatBold", popup: null, ignored: false },
        hasHotkey,
      ),
      false,
    );
    assert.equal(
      shouldFocusReplyOnButtonClick(
        { disabled: false, shortcutId: "formatStrike", popup: null, ignored: false },
        hasHotkey,
      ),
      true,
    );
    assert.equal(
      shouldFocusReplyOnButtonClick(
        { disabled: false, shortcutId: null, popup: "menu", ignored: false },
        hasHotkey,
      ),
      false,
    );
    assert.equal(
      shouldFocusReplyOnButtonClick(
        { disabled: true, shortcutId: null, popup: null, ignored: false },
        hasHotkey,
      ),
      false,
    );
  });
});
