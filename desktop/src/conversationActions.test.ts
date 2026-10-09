import assert from "node:assert/strict";
import test from "node:test";
import { chooseConversationActionsAnchor, pinTargetConversationId } from "./conversationActions.ts";

const base = {
  focusedRow: false,
  focusInThread: false,
  typing: false,
  listRowVisible: true,
  headerAvailable: true,
  hasSelection: true,
};

test("pin uses the focused list row, otherwise the selected thread", () => {
  const row = {
    closest(selector: string) {
      if (!selector.includes("conv-row")) return null;
      return { getAttribute: (name: string) => (name === "data-conversation-id" ? "row-1" : null) };
    },
  };
  const pin = {
    closest(selector: string) {
      if (!selector.includes("pin-cell")) return null;
      return { getAttribute: (name: string) => (name === "data-conversation-id" ? "pin-9" : null) };
    },
  };
  const empty = {
    closest() {
      return { getAttribute: () => "" };
    },
  };
  assert.equal(pinTargetConversationId("selected", row), "row-1");
  assert.equal(pinTargetConversationId("selected", pin), "pin-9");
  assert.equal(pinTargetConversationId("selected", { closest: () => null }), "selected");
  assert.equal(pinTargetConversationId("selected", empty), "selected");
  assert.equal(pinTargetConversationId(null, { closest: () => null }), null);
  assert.equal(pinTargetConversationId(undefined, null), null);
});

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
