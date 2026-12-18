import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  },
  document: {
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      getAttribute: () => null,
      setAttribute() {},
      removeAttribute() {},
    },
  },
});

const { applyModifiedSend, nextUnreadThreadId, sanitizeModifiedSend, MODIFIED_SEND_ACTIONS } = await import("./modifiedSend.ts");

test("next unread skips read threads and stays put when none are unread", () => {
  const listed = [
    { id: "a", unread: false },
    { id: "b", unread: false },
    { id: "c", unread: true },
    { id: "d", unread: false },
  ];
  assert.equal(nextUnreadThreadId(listed, "a"), "c");
  assert.equal(nextUnreadThreadId(listed, "c"), null);
  assert.equal(nextUnreadThreadId(listed.map((item) => ({ ...item, unread: item.id === "a" })), "b"), "a");
  assert.equal(
    nextUnreadThreadId(
      listed.map((item) => ({ ...item, unread: false })),
      "b",
    ),
    null,
  );
});

test("an unknown modified-send value falls back to review", () => {
  assert.equal(sanitizeModifiedSend("archive"), "archive");
  assert.equal(sanitizeModifiedSend("nope"), "review");
  assert.equal(sanitizeModifiedSend(null), "review");
  assert.equal(MODIFIED_SEND_ACTIONS[0]?.id, "review");
});

test("a follow-up runs once and its undo reverses that step", () => {
  const calls: string[] = [];
  const effects = {
    archive: (id: string) => {
      calls.push(`archive:${id}`);
      return true;
    },
    unarchive: (id: string) => {
      calls.push(`unarchive:${id}`);
    },
    markUnread: () => false,
    markRead: () => {},
    addTodo: () => false,
    removeTodo: () => {},
    mute: () => false,
    unmute: () => {},
    pin: () => false,
    unpin: () => {},
    markDone: () => false,
    clearDone: () => {},
    openNext: () => null,
    select: () => {},
  };
  const undo = applyModifiedSend("archive", "thread-1", effects);
  undo?.();
  assert.deepEqual(calls, ["archive:thread-1", "unarchive:thread-1"]);
});

test("a follow-up that changes nothing has no undo", () => {
  let undone = false;
  const undo = applyModifiedSend("pin", "thread-1", {
    archive: () => false,
    unarchive: () => {},
    markUnread: () => false,
    markRead: () => {},
    addTodo: () => false,
    removeTodo: () => {},
    mute: () => false,
    unmute: () => {},
    pin: () => false,
    unpin: () => {
      undone = true;
    },
    markDone: () => false,
    clearDone: () => {},
    openNext: () => null,
    select: () => {},
  });
  assert.equal(undo, null);
  assert.equal(undone, false);
});

test("open next remembers the thread that was open", () => {
  const calls: string[] = [];
  const undo = applyModifiedSend("next", "thread-1", {
    archive: () => false,
    unarchive: () => {},
    markUnread: () => false,
    markRead: () => {},
    addTodo: () => false,
    removeTodo: () => {},
    mute: () => false,
    unmute: () => {},
    pin: () => false,
    unpin: () => {},
    markDone: () => false,
    clearDone: () => {},
    openNext: () => {
      calls.push("next");
      return "thread-1";
    },
    select: (id: string) => {
      calls.push(`select:${id}`);
    },
  });
  undo?.();
  assert.deepEqual(calls, ["next", "select:thread-1"]);
});

test("the setting defaults to review and stores a known action", async () => {
  store.set("z8l.modifiedSend", "nope");
  const { getAppPrefs, patchAppPrefs } = await import("./appPrefs.ts");
  assert.equal(getAppPrefs().modifiedSend, "review");
  patchAppPrefs({ modifiedSend: "archive" });
  assert.equal(getAppPrefs().modifiedSend, "archive");
  assert.equal(store.get("z8l.modifiedSend"), "archive");
});
