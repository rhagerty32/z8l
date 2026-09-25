import assert from "node:assert/strict";
import test from "node:test";
import { chooseConversationActionsAnchor } from "./conversationActions.ts";

const base = {
  focusedRow: false,
  focusInThread: false,
  typing: false,
  listRowVisible: true,
  headerAvailable: true,
  hasSelection: true,
};

test("a focused list row keeps the menu on that row", () => {
  assert.equal(
    chooseConversationActionsAnchor({ ...base, focusedRow: true, listRowVisible: false }),
    "focused-row",
  );
});

test("a hidden list anchors on the thread header", () => {
  assert.equal(
    chooseConversationActionsAnchor({ ...base, listRowVisible: false }),
    "header",
  );
});

test("focus in the thread anchors on the header even when the list is open", () => {
  assert.equal(
    chooseConversationActionsAnchor({ ...base, focusInThread: true }),
    "header",
  );
});

test("typing in the thread keeps the visible list row", () => {
  assert.equal(
    chooseConversationActionsAnchor({ ...base, focusInThread: true, typing: true }),
    "selected-row",
  );
});

test("period from outside the thread still uses the visible selected row", () => {
  assert.equal(chooseConversationActionsAnchor(base), "selected-row");
});

test("nothing to anchor returns none", () => {
  assert.equal(
    chooseConversationActionsAnchor({
      ...base,
      listRowVisible: false,
      headerAvailable: false,
      hasSelection: false,
    }),
    "none",
  );
});
