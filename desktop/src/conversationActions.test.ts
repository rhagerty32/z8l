import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseConversationActionsAnchor,
  LABEL_MENU_LABEL,
  pinTargetConversationId,
  requestOpenLabel,
  requestOpenMove,
} from "./conversationActions.ts";
import { closeThreadPicker, getThreadPicker } from "./threadPicker.ts";

const base = {
  focusedRow: false,
  focusInThread: false,
  typing: false,
  listRowVisible: true,
  headerAvailable: true,
  hasSelection: true,
};

test("archive, pin, mute, trash, spam, and mark share the focused list row, otherwise the selected thread", () => {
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

test("requestOpenLabel opens the label picker for the focused row", () => {
  assert.equal(LABEL_MENU_LABEL, "Label");
  assert.equal(requestOpenLabel("thread-7"), false);

  class Element {
    attrs: Record<string, string> = {};
    parent: Element | null = null;
    getAttribute(name: string) {
      return this.attrs[name] ?? null;
    }
    matches(selector: string) {
      const cls = selector.startsWith(".") ? selector.slice(1) : "";
      return cls.length > 0 && (this.attrs.class ?? "").split(/\s+/).includes(cls);
    }
    closest(selector: string): Element | null {
      const parts = selector.split(",").map((part) => part.trim());
      let node: Element | null = this;
      while (node) {
        if (parts.some((part) => node!.matches(part))) return node;
        node = node.parent;
      }
      return null;
    }
    querySelector(): Element | null {
      return null;
    }
    getBoundingClientRect() {
      return { x: 72, y: 12, width: 48, height: 28, right: 120, bottom: 40, top: 12, left: 72 };
    }
  }
  class HTMLElement extends Element {}

  const row = new HTMLElement();
  row.attrs = { class: "conv-row", "data-conversation-id": "thread-7" };

  const prev = {
    document: globalThis.document,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    CSS: globalThis.CSS,
  };
  Object.assign(globalThis, {
    Element,
    HTMLElement,
    CSS: { escape: (value: string) => value },
    document: {
      activeElement: row,
      querySelector(selector: string) {
        if (selector.includes("data-z8l-menu") || selector.includes("data-z8l-snooze") || selector.includes("data-z8l-picker")) {
          return null;
        }
        if (selector.includes("thread-pane")) return null;
        if (selector.includes("thread-7")) return row;
        return null;
      },
    },
  });

  try {
    closeThreadPicker(false);
    assert.equal(requestOpenLabel("other"), true);
    assert.equal(getThreadPicker()?.kind, "label");
    assert.equal(getThreadPicker()?.conversationId, "thread-7");
    closeThreadPicker(false);

    assert.equal(requestOpenMove("other"), true);
    assert.equal(getThreadPicker()?.kind, "move");
    closeThreadPicker(false);

    const blocked = {
      activeElement: row,
      querySelector(selector: string) {
        if (selector.includes("data-z8l-menu")) return row;
        return null;
      },
    };
    Object.assign(globalThis, { document: blocked });
    assert.equal(requestOpenLabel("thread-7"), false);
    assert.equal(getThreadPicker(), null);
  } finally {
    closeThreadPicker(false);
    globalThis.document = prev.document;
    globalThis.Element = prev.Element;
    globalThis.HTMLElement = prev.HTMLElement;
    globalThis.CSS = prev.CSS;
  }
});
