import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  },
});

const { formatShortcut, shortcutKeyParts, eventMatchesBinding, findShortcutConflict, scopesOverlap, getBinding, migratedReplyAll, applyStoredShortcuts, SHORTCUTS, SHORTCUT_SECTIONS, COMPOSER_SHORTCUT_NOTE } =
  await import("./shortcuts.ts");

test("send is ⌘↵ by default; Enter is not send", () => {
  const send = SHORTCUTS.find((item) => item.id === "send");
  const newline = SHORTCUTS.find((item) => item.id === "newLine");
  const later = SHORTCUTS.find((item) => item.id === "scheduleSend");
  const alt = SHORTCUTS.find((item) => item.id === "sendAlternate");
  assert.deepEqual(send?.default, { key: "enter", meta: true });
  assert.deepEqual(newline?.default, { key: "enter", shift: true });
  assert.deepEqual(later?.default, { key: "enter", meta: true, alt: true });
  const reviewSend = SHORTCUTS.find((item) => item.id === "sendWithReview");
  const toggleReview = SHORTCUTS.find((item) => item.id === "toggleReview");
  assert.deepEqual(reviewSend?.default, { key: "enter", meta: true, shift: true });
  assert.deepEqual(toggleReview?.default, { key: "r", meta: true, shift: true });
  assert.equal(formatShortcut(reviewSend!.default), "⇧⌘↵");
  assert.equal(formatShortcut(toggleReview!.default), "⇧⌘R");
  assert.equal(alt?.default.key, "");
});

test("next and previous message are bare N and P", () => {
  const next = SHORTCUTS.find((shortcut) => shortcut.id === "nextMessage");
  const prev = SHORTCUTS.find((shortcut) => shortcut.id === "previousMessage");
  assert.ok(next);
  assert.ok(prev);
  assert.equal(next.section, "navigation");
  assert.equal(prev.section, "navigation");
  assert.equal(next.label, "Next message");
  assert.equal(prev.label, "Previous message");
  assert.match(next.description, /↓ does the same in the reading pane/);
  assert.match(prev.description, /↑ does the same in the reading pane/);
  assert.equal(/↵ opens its actions/.test(next.description + prev.description), false);
  assert.deepEqual(next.default, { key: "n" });
  assert.deepEqual(prev.default, { key: "p" });
  assert.equal(formatShortcut(next.default), "N");
  assert.equal(formatShortcut(prev.default), "P");
  assert.deepEqual(shortcutKeyParts(next.default), ["N"]);
  assert.deepEqual(shortcutKeyParts(prev.default), ["P"]);
});

test("mute and unmute is bare M and does not collide with other defaults", () => {
  const mute = SHORTCUTS.find((item) => item.id === "toggleMute");
  assert.ok(mute);
  assert.equal(mute.section, "thread");
  assert.equal(mute.label, "Mute / Unmute");
  assert.match(mute.description, /focused list row/);
  assert.match(mute.description, /selected thread/);
  assert.deepEqual(mute.default, { key: "m" });
  assert.equal(formatShortcut(mute.default), "M");
  assert.deepEqual(shortcutKeyParts(mute.default), ["M"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(mute.default) + mute.label + mute.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "toggleMute" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "toggleMute")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === mute.default.key &&
      Boolean(other.meta) === Boolean(mute.default.meta) &&
      Boolean(other.ctrl) === Boolean(mute.default.ctrl) &&
      Boolean(other.shift) === Boolean(mute.default.shift) &&
      Boolean(other.alt) === Boolean(mute.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("mark as unread is bare U like Gmail and does not collide with other defaults", () => {
  const unread = SHORTCUTS.find((item) => item.id === "markUnread");
  assert.ok(unread);
  assert.equal(unread.section, "thread");
  assert.equal(unread.label, "Mark as unread");
  assert.match(unread.description, /focused list row/);
  assert.match(unread.description, /selected thread/);
  assert.match(unread.description, /as unread/);
  assert.deepEqual(unread.default, { key: "u" });
  assert.equal(formatShortcut(unread.default), "U");
  assert.deepEqual(shortcutKeyParts(unread.default), ["U"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(unread.default) + unread.label + unread.description), false);
  const goUnread = SHORTCUTS.find((item) => item.id === "navUnread");
  const nextMessage = SHORTCUTS.find((item) => item.id === "nextMessage");
  const previousMessage = SHORTCUTS.find((item) => item.id === "previousMessage");
  assert.ok(goUnread);
  assert.equal(goUnread.default.key, "1");
  assert.equal(Boolean(goUnread.default.meta), true);
  assert.equal(nextMessage?.default.key, "n");
  assert.equal(previousMessage?.default.key, "p");
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "markUnread" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "markUnread")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === unread.default.key &&
      Boolean(other.meta) === Boolean(unread.default.meta) &&
      Boolean(other.ctrl) === Boolean(unread.default.ctrl) &&
      Boolean(other.shift) === Boolean(unread.default.shift) &&
      Boolean(other.alt) === Boolean(unread.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("mark as read is ⇧I like Gmail and does not collide with other defaults", () => {
  const read = SHORTCUTS.find((item) => item.id === "markRead");
  assert.ok(read);
  assert.equal(read.section, "thread");
  assert.equal(read.label, "Mark as read");
  assert.match(read.description, /focused list row/);
  assert.match(read.description, /selected thread/);
  assert.match(read.description, /as read/);
  assert.deepEqual(read.default, { key: "i", shift: true });
  assert.equal(formatShortcut(read.default), "⇧I");
  assert.deepEqual(shortcutKeyParts(read.default), ["⇧", "I"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(read.default) + read.label + read.description), false);
  const inspector = SHORTCUTS.find((item) => item.id === "toggleInspector");
  assert.ok(inspector);
  assert.equal(inspector.default.key, "]");
  assert.equal(Boolean(inspector.default.meta), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "markRead" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "markRead")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === read.default.key &&
      Boolean(other.meta) === Boolean(read.default.meta) &&
      Boolean(other.ctrl) === Boolean(read.default.ctrl) &&
      Boolean(other.shift) === Boolean(read.default.shift) &&
      Boolean(other.alt) === Boolean(read.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("delete is ⇧# like Gmail and does not collide with other defaults", () => {
  const trash = SHORTCUTS.find((item) => item.id === "trash");
  assert.ok(trash);
  assert.equal(trash.section, "thread");
  assert.equal(trash.label, "Delete");
  assert.match(trash.description, /focused list row/);
  assert.match(trash.description, /selected thread/);
  assert.match(trash.description, /Trash/);
  assert.match(trash.description, /delete it forever/);
  assert.deepEqual(trash.default, { key: "#", shift: true });
  assert.equal(formatShortcut(trash.default), "⇧#");
  assert.deepEqual(shortcutKeyParts(trash.default), ["⇧", "#"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(trash.default) + trash.label + trash.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "trash" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "trash")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === trash.default.key &&
      Boolean(other.meta) === Boolean(trash.default.meta) &&
      Boolean(other.ctrl) === Boolean(trash.default.ctrl) &&
      Boolean(other.shift) === Boolean(trash.default.shift) &&
      Boolean(other.alt) === Boolean(trash.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("archive and restore is bare E and reaches the focused row or selected thread", () => {
  const archive = SHORTCUTS.find((item) => item.id === "archive");
  assert.ok(archive);
  assert.equal(archive.section, "thread");
  assert.equal(archive.label, "Archive / Restore");
  assert.match(archive.description, /focused list row/);
  assert.match(archive.description, /selected thread/);
  assert.match(archive.description, /Restore from Archive or Spam/);
  assert.deepEqual(archive.default, { key: "e" });
  assert.equal(formatShortcut(archive.default), "E");
  assert.deepEqual(shortcutKeyParts(archive.default), ["E"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(archive.default) + archive.label + archive.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "archive" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "archive")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === archive.default.key &&
      Boolean(other.meta) === Boolean(archive.default.meta) &&
      Boolean(other.ctrl) === Boolean(archive.default.ctrl) &&
      Boolean(other.shift) === Boolean(archive.default.shift) &&
      Boolean(other.alt) === Boolean(archive.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("spam is ⇧! and reaches the focused row or selected thread", () => {
  const spam = SHORTCUTS.find((item) => item.id === "spam");
  assert.ok(spam);
  assert.equal(spam.section, "thread");
  assert.equal(spam.label, "Spam");
  assert.match(spam.description, /focused list row/);
  assert.match(spam.description, /selected thread/);
  assert.match(spam.description, /Not spam/);
  assert.deepEqual(spam.default, { key: "!", shift: true });
  assert.equal(formatShortcut(spam.default), "⇧!");
  assert.deepEqual(shortcutKeyParts(spam.default), ["⇧", "!"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(spam.default) + spam.label + spam.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "spam" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "spam")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === spam.default.key &&
      Boolean(other.meta) === Boolean(spam.default.meta) &&
      Boolean(other.ctrl) === Boolean(spam.default.ctrl) &&
      Boolean(other.shift) === Boolean(spam.default.shift) &&
      Boolean(other.alt) === Boolean(spam.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("pin and unpin is bare S and does not collide with other defaults", () => {
  const pin = SHORTCUTS.find((item) => item.id === "togglePin");
  assert.ok(pin);
  assert.equal(pin.section, "thread");
  assert.equal(pin.label, "Pin / Unpin");
  assert.match(pin.description, /focused list row/);
  assert.match(pin.description, /selected thread/);
  assert.deepEqual(pin.default, { key: "s" });
  assert.equal(formatShortcut(pin.default), "S");
  assert.deepEqual(shortcutKeyParts(pin.default), ["S"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(pin.default) + pin.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "togglePin" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "togglePin")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === pin.default.key &&
      Boolean(other.meta) === Boolean(pin.default.meta) &&
      Boolean(other.ctrl) === Boolean(pin.default.ctrl) &&
      Boolean(other.shift) === Boolean(pin.default.shift) &&
      Boolean(other.alt) === Boolean(pin.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("label is bare L and does not collide with other defaults", () => {
  const label = SHORTCUTS.find((item) => item.id === "openLabel");
  assert.ok(label);
  assert.equal(label.section, "thread");
  assert.equal(label.label, "Label");
  assert.match(label.description, /focused list row/);
  assert.match(label.description, /selected thread/);
  assert.deepEqual(label.default, { key: "l" });
  assert.equal(formatShortcut(label.default), "L");
  assert.deepEqual(shortcutKeyParts(label.default), ["L"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(label.default) + label.label + label.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "openLabel" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "openLabel")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === label.default.key &&
      Boolean(other.meta) === Boolean(label.default.meta) &&
      Boolean(other.ctrl) === Boolean(label.default.ctrl) &&
      Boolean(other.shift) === Boolean(label.default.shift) &&
      Boolean(other.alt) === Boolean(label.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("move is bare V and does not collide with other defaults", () => {
  const move = SHORTCUTS.find((item) => item.id === "moveToFolder");
  assert.ok(move);
  assert.equal(move.section, "thread");
  assert.equal(move.label, "Move");
  assert.match(move.description, /focused list row/);
  assert.match(move.description, /selected thread/);
  assert.deepEqual(move.default, { key: "v" });
  assert.equal(formatShortcut(move.default), "V");
  assert.deepEqual(shortcutKeyParts(move.default), ["V"]);
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(move.default) + move.label + move.description), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "moveToFolder" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "moveToFolder")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === move.default.key &&
      Boolean(other.meta) === Boolean(move.default.meta) &&
      Boolean(other.ctrl) === Boolean(move.default.ctrl) &&
      Boolean(other.shift) === Boolean(move.default.shift) &&
      Boolean(other.alt) === Boolean(move.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("remind me later is bare H and does not collide with other defaults", () => {
  const remind = SHORTCUTS.find((item) => item.id === "remindLater");
  assert.ok(remind);
  assert.equal(remind.section, "thread");
  assert.equal(remind.label, "Remind me later");
  assert.match(remind.description, /focused list row/);
  assert.match(remind.description, /selected thread/);
  assert.deepEqual(remind.default, { key: "h" });
  assert.equal(formatShortcut(remind.default), "H");
  assert.equal(/Ctrl|Windows/i.test(formatShortcut(remind.default)), false);
  const collisions = SHORTCUTS.filter((item) => {
    if (item.id === "remindLater" || !item.default.key || !scopesOverlap(item.scopes, SHORTCUTS.find((d) => d.id === "remindLater")!.scopes)) return false;
    const other = item.default;
    return (
      other.key === remind.default.key &&
      Boolean(other.meta) === Boolean(remind.default.meta) &&
      Boolean(other.ctrl) === Boolean(remind.default.ctrl) &&
      Boolean(other.shift) === Boolean(remind.default.shift) &&
      Boolean(other.alt) === Boolean(remind.default.alt)
    );
  });
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("conversation actions opens with period and no modifiers", () => {
  const item = SHORTCUTS.find((shortcut) => shortcut.id === "openConversationMenu");
  assert.ok(item);
  assert.equal(item.section, "thread");
  assert.equal(item.label, "Conversation actions");
  assert.match(item.description, /selected or focused/);
  assert.deepEqual(item.default, { key: "." });
  assert.equal(formatShortcut(item.default), ".");
  assert.deepEqual(shortcutKeyParts(item.default), ["."]);
  assert.equal(formatShortcut(item.default).includes("Ctrl"), false);
});

test("saved reply chord ⌘R becomes R", () => {
  const applied = applyStoredShortcuts({
    bindings: { focusReply: { key: "r", meta: true } },
  });
  assert.deepEqual(applied.focusReply, { key: "r" });
  assert.deepEqual(applied.refresh, { key: "r", meta: true });
});

test("refresh is ⌘R from anywhere and owns that chord", () => {
  const refresh = SHORTCUTS.find((item) => item.id === "refresh");
  assert.ok(refresh);
  assert.equal(refresh.section, "view");
  assert.equal(refresh.label, "Refresh");
  assert.match(refresh.description, /anywhere/);
  assert.match(refresh.description, /writing/);
  assert.deepEqual(refresh.default, { key: "r", meta: true });
  assert.deepEqual(refresh.scopes, ["global"]);
  assert.equal(formatShortcut(refresh.default), "⌘R");
  assert.equal(findShortcutConflict("refresh", refresh.default), null);
  const same = SHORTCUTS.filter(
    (item) =>
      item.id !== "refresh" &&
      item.default.key === "r" &&
      Boolean(item.default.meta) &&
      !item.default.shift &&
      !item.default.alt &&
      !item.default.ctrl,
  );
  assert.deepEqual(same.map((item) => item.id), []);

  const applied = applyStoredShortcuts({
    bindings: {
      refresh: { key: "r", meta: true, alt: true },
      archive: { key: "r", meta: true },
    },
  });
  assert.deepEqual(applied.refresh, { key: "r", meta: true });
  assert.deepEqual(applied.archive, { key: "" });
  assert.deepEqual(applied.focusReply, { key: "r" });
});

test("saved sidebar and inspector chords move to [ and ]", () => {
  const applied = applyStoredShortcuts({
    bindings: {
      toggleSidebar: { key: "s", meta: true },
      toggleInspector: { key: "i", meta: true },
      focusPreviousSurface: { key: "[" },
      focusNextSurface: { key: "]" },
      archive: { key: "e", shift: true },
    },
  });
  assert.deepEqual(applied.toggleSidebar, { key: "[" });
  assert.deepEqual(applied.toggleInspector, { key: "]" });
  assert.deepEqual(applied.focusPreviousSurface, { key: "[", meta: true, shift: true });
  assert.deepEqual(applied.focusNextSurface, { key: "]", meta: true, shift: true });
  assert.deepEqual(applied.archive, { key: "e", shift: true });
});

test("the old back and inspector chords move to thread history", () => {
  const applied = applyStoredShortcuts({
    bindings: {
      focusPreviousSurface: { key: "[", meta: true },
      focusInspector: { key: "]", meta: true },
    },
  });
  assert.deepEqual(applied.focusPreviousSurface, { key: "[", meta: true, shift: true });
  assert.deepEqual(applied.focusInspector, { key: "i", meta: true, shift: true });
  assert.deepEqual(applied.historyBack, { key: "[", meta: true });
  assert.deepEqual(applied.historyForward, { key: "]", meta: true });
});

test("thread history is ⌘[ and ⌘], and surface focus is ⇧⌘[ and ⇧⌘]", () => {
  const back = SHORTCUTS.find((item) => item.id === "historyBack");
  const forward = SHORTCUTS.find((item) => item.id === "historyForward");
  const prev = SHORTCUTS.find((item) => item.id === "focusPreviousSurface");
  const next = SHORTCUTS.find((item) => item.id === "focusNextSurface");
  assert.ok(back);
  assert.ok(forward);
  assert.ok(prev);
  assert.ok(next);
  assert.equal(back.section, "navigation");
  assert.equal(forward.section, "navigation");
  assert.equal(back.label, "Back");
  assert.equal(forward.label, "Forward");
  assert.match(back.description, /mouse back button/);
  assert.match(forward.description, /mouse forward button/);
  assert.deepEqual(back.default, { key: "[", meta: true });
  assert.deepEqual(forward.default, { key: "]", meta: true });
  assert.equal(formatShortcut(back.default), "⌘[");
  assert.equal(formatShortcut(forward.default), "⌘]");
  assert.equal(prev.section, "navigation");
  assert.equal(next.section, "navigation");
  assert.equal(prev.label, "Previous surface");
  assert.equal(next.label, "Next surface");
  assert.match(prev.description, /mailbox, list, thread, or inspector/);
  assert.match(next.description, /mailbox, list, thread, or inspector/);
  assert.deepEqual(prev.default, { key: "[", meta: true, shift: true });
  assert.deepEqual(next.default, { key: "]", meta: true, shift: true });
  assert.equal(formatShortcut(prev.default), "⇧⌘[");
  assert.equal(formatShortcut(next.default), "⇧⌘]");
  assert.deepEqual(shortcutKeyParts(prev.default), ["⇧", "⌘", "["]);
  assert.deepEqual(shortcutKeyParts(next.default), ["⇧", "⌘", "]"]);
  const collisions = SHORTCUTS.filter((item) => findShortcutConflict(item.id, item.default));
  assert.deepEqual(
    collisions.map((item) => item.id),
    [],
  );
});

test("go to is bare G and names Inbox, Sent, and Settings", () => {
  const go = SHORTCUTS.find((item) => item.id === "openGo");
  assert.ok(go);
  assert.equal(go.section, "go");
  assert.equal(go.label, "Go to");
  assert.match(go.description, /I for Inbox/);
  assert.match(go.description, /S for Sent/);
  assert.match(go.description, /comma for Settings/);
  assert.deepEqual(go.default, { key: "g" });
  assert.equal(formatShortcut(go.default), "G");
  assert.deepEqual(shortcutKeyParts(go.default), ["G"]);
  assert.equal(/Ctrl|Windows/i.test(go.description), false);
});

test("keyboard help is ⇧/ and shortcut copy stays Mac-only", () => {
  const help = SHORTCUTS.find((item) => item.id === "keyboardHelp");
  assert.ok(help);
  assert.equal(help.section, "view");
  assert.equal(help.label, "Keyboard shortcuts");
  assert.match(help.description, /⇧\//);
  assert.deepEqual(help.default, { key: "?", shift: true });
  assert.equal(Boolean(help.default.meta), false);
  assert.equal(Boolean(help.default.ctrl), false);
  assert.equal(Boolean(help.default.alt), false);
  assert.equal(formatShortcut(help.default), "⇧/");
  assert.deepEqual(shortcutKeyParts(help.default), ["⇧", "/"]);
  const send = SHORTCUTS.find((item) => item.id === "send");
  assert.match(send?.description ?? "", /⌘↵/);
  assert.match(send?.description ?? "", /Enter never sends/);
  assert.equal(/Ctrl|Windows/i.test(send?.description ?? ""), false);
  assert.match(COMPOSER_SHORTCUT_NOTE, /⌘↵ sends/);
  assert.match(COMPOSER_SHORTCUT_NOTE, /⇧↵/);
  assert.equal(/Return sends|Ctrl|Windows/i.test(COMPOSER_SHORTCUT_NOTE), false);
  for (const item of SHORTCUTS) {
    assert.equal(/Ctrl|Windows/i.test(item.label), false, item.id);
    assert.equal(/Ctrl|Windows/i.test(item.description), false, item.id);
    assert.equal(/Ctrl|Windows/i.test(formatShortcut(item.default)), false, item.id);
  }
});

test("shortcut chrome always uses Mac glyphs, never Ctrl", () => {
  assert.equal(formatShortcut({ key: "n", meta: true }), "⌘N");
  assert.equal(formatShortcut({ key: "k", meta: true }), "⌘K");
  assert.equal(formatShortcut({ key: "enter", meta: true, shift: true }), "⇧⌘↵");
  assert.equal(formatShortcut({ key: "s", meta: true, ctrl: true }), "⌃⌘S");
  assert.equal(formatShortcut({ key: "r", meta: true, alt: true }), "⌥⌘R");
  assert.equal(formatShortcut({ key: "tab", shift: true }), "⇧⇥");
  assert.deepEqual(shortcutKeyParts({ key: "tab", shift: true }), ["⇧", "⇥"]);
  assert.equal(formatShortcut({ key: "arrowleft" }), "←");
  assert.equal(formatShortcut({ key: "escape" }), "⎋");
  assert.deepEqual(shortcutKeyParts({ key: "n", meta: true }), ["⌘", "N"]);
  assert.deepEqual(shortcutKeyParts({ key: "k", meta: true }), ["⌘", "K"]);
  assert.deepEqual(shortcutKeyParts({ key: "1", meta: true, shift: true }), ["⇧", "⌘", "1"]);
  assert.ok(!formatShortcut({ key: "n", meta: true }).includes("Ctrl"));
  assert.ok(!shortcutKeyParts({ key: "n", meta: true }).includes("Ctrl"));
});

function press(partial: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...partial,
  } as KeyboardEvent;
}

test("shortcut reference lists the live mailbox chords in Navigation, Thread actions, and Go to", () => {
  assert.deepEqual(
    SHORTCUT_SECTIONS.map((section) => section.title),
    ["Navigation", "Sidebar", "Inspector", "Thread actions", "Go to", "Message", "Composer", "View", "Settings", "Menus and dialogs"],
  );

  const expectKey = (id: string, section: string, binding: { key: string; shift?: boolean; meta?: boolean }) => {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, section, id);
    assert.equal(item.default.key, binding.key, id);
    assert.equal(Boolean(item.default.shift), Boolean(binding.shift), id);
    assert.equal(Boolean(item.default.meta), Boolean(binding.meta), id);
    assert.equal(/Ctrl|Windows/i.test(formatShortcut(item.default)), false, id);
  };

  expectKey("nextConversation", "navigation", { key: "j" });
  expectKey("previousConversation", "navigation", { key: "k" });
  expectKey("openThread", "navigation", { key: "enter" });
  expectKey("backToThreadList", "message", { key: "escape" });
  expectKey("nextMessage", "navigation", { key: "n" });
  expectKey("previousMessage", "navigation", { key: "p" });
  expectKey("latestMessage", "navigation", { key: "n", shift: true });
  expectKey("focusReply", "message", { key: "r" });
  expectKey("replyAll", "message", { key: "a" });
  expectKey("forwardMessage", "message", { key: "f" });
  expectKey("toggleMessage", "message", { key: "o" });
  expectKey("toggleAllMessages", "message", { key: "o", shift: true });
  expectKey("openAttachment", "message", { key: "a", shift: true });
  expectKey("historyBack", "navigation", { key: "[", meta: true });
  expectKey("historyForward", "navigation", { key: "]", meta: true });
  expectKey("focusPreviousSurface", "navigation", { key: "[", meta: true, shift: true });
  expectKey("focusNextSurface", "navigation", { key: "]", meta: true, shift: true });
  expectKey("togglePin", "thread", { key: "s" });
  expectKey("toggleMute", "thread", { key: "m" });
  expectKey("markRead", "thread", { key: "i", shift: true });
  expectKey("markUnread", "thread", { key: "u" });
  expectKey("openLabel", "thread", { key: "l" });
  expectKey("moveToFolder", "thread", { key: "v" });
  expectKey("archive", "thread", { key: "e" });
  expectKey("spam", "thread", { key: "!", shift: true });
  expectKey("trash", "thread", { key: "#", shift: true });
  expectKey("remindLater", "thread", { key: "h" });
  expectKey("openConversationMenu", "thread", { key: "." });
  expectKey("openMessageMenu", "thread", { key: "enter" });
  expectKey("selectThread", "thread", { key: "a", meta: true });
  expectKey("toggleRowSelect", "thread", { key: "x" });
  expectKey("extendSelectionDown", "thread", { key: "j", shift: true });
  expectKey("extendSelectionUp", "thread", { key: "k", shift: true });
  expectKey("selectAllVisible", "thread", { key: "a", meta: true });
  expectKey("clearRowSelection", "thread", { key: "escape" });
  expectKey("openGo", "go", { key: "g" });
  expectKey("keyboardHelp", "view", { key: "?", shift: true });
  expectKey("openSettings", "view", { key: ",", meta: true });
  expectKey("settingsNextSection", "settings", { key: "arrowdown" });
  expectKey("settingsPreviousSection", "settings", { key: "arrowup" });
  expectKey("settingsOpenSection", "settings", { key: "arrowright" });
  expectKey("settingsBackToSections", "settings", { key: "arrowleft" });

  const help = SHORTCUTS.find((item) => item.id === "keyboardHelp")!;
  assert.equal(eventMatchesBinding(press({ key: "?", shiftKey: true }), help.default), true);
  assert.equal(eventMatchesBinding(press({ key: "/", shiftKey: true }), help.default), true);
  assert.equal(eventMatchesBinding(press({ key: "?" }), help.default), false);
  assert.equal(eventMatchesBinding(press({ key: "?", shiftKey: true, metaKey: true }), help.default), false);
  assert.equal(formatShortcut(help.default).includes("Ctrl"), false);

  const extendDown = SHORTCUTS.find((item) => item.id === "extendSelectionDown")!;
  const extendUp = SHORTCUTS.find((item) => item.id === "extendSelectionUp")!;
  const toggleRow = SHORTCUTS.find((item) => item.id === "toggleRowSelect")!;
  const selectAll = SHORTCUTS.find((item) => item.id === "selectAllVisible")!;
  const clearRows = SHORTCUTS.find((item) => item.id === "clearRowSelection")!;
  assert.equal(formatShortcut(extendDown.default), "⇧J");
  assert.equal(formatShortcut(extendUp.default), "⇧K");
  assert.equal(formatShortcut(toggleRow.default), "X");
  assert.equal(formatShortcut(selectAll.default), "⌘A");
  assert.equal(formatShortcut(clearRows.default), "⎋");
  assert.deepEqual(shortcutKeyParts(extendDown.default), ["⇧", "J"]);
  assert.equal(eventMatchesBinding(press({ key: "j", shiftKey: true }), extendDown.default), true);
  assert.equal(eventMatchesBinding(press({ key: "j" }), extendDown.default), false);
  assert.equal(eventMatchesBinding(press({ key: "x" }), toggleRow.default), true);
  assert.equal(eventMatchesBinding(press({ key: "x", shiftKey: true }), toggleRow.default), false);
  const next = SHORTCUTS.find((item) => item.id === "nextConversation")!;
  assert.equal(eventMatchesBinding(press({ key: "j", shiftKey: true }), next.default), false);
  assert.equal(findShortcutConflict("selectAllVisible", getBinding("selectAllVisible")), null);
  assert.equal(findShortcutConflict("clearRowSelection", getBinding("clearRowSelection")), null);
  assert.equal(findShortcutConflict("toggleRowSelect", getBinding("toggleRowSelect")), null);
  assert.equal(findShortcutConflict("selectAllVisible", { key: "e" })?.id, "archive");

  const newest = SHORTCUTS.find((item) => item.id === "latestMessage")!;
  const toggle = SHORTCUTS.find((item) => item.id === "toggleMessage")!;
  const toggleAll = SHORTCUTS.find((item) => item.id === "toggleAllMessages")!;
  const forward = SHORTCUTS.find((item) => item.id === "forwardMessage")!;
  const attachment = SHORTCUTS.find((item) => item.id === "openAttachment")!;
  assert.equal(formatShortcut(newest.default), "⇧N");
  assert.equal(formatShortcut(toggle.default), "O");
  assert.equal(formatShortcut(toggleAll.default), "⇧O");
  assert.equal(formatShortcut(forward.default), "F");
  assert.equal(formatShortcut(attachment.default), "⇧A");
  const replyAll = SHORTCUTS.find((item) => item.id === "replyAll")!;
  assert.equal(formatShortcut(replyAll.default), "A");
  assert.deepEqual(shortcutKeyParts(replyAll.default), ["A"]);
  assert.equal(Boolean(replyAll.default.meta || replyAll.default.shift || replyAll.default.alt), false);
  assert.equal(eventMatchesBinding(press({ key: "a" }), replyAll.default), true);
  assert.equal(eventMatchesBinding(press({ key: "a", shiftKey: true }), replyAll.default), false);
  assert.equal(findShortcutConflict("replyAll", getBinding("replyAll")), null);
  assert.equal(findShortcutConflict("openAttachment", getBinding("openAttachment")), null);
  assert.deepEqual(migratedReplyAll({ key: "r", meta: true, shift: true }, replyAll.default), replyAll.default);
  assert.deepEqual(
    migratedReplyAll({ key: "r", meta: true, shift: true, alt: true }, replyAll.default),
    replyAll.default,
  );
  assert.deepEqual(migratedReplyAll({ key: "a", shift: true }, replyAll.default), { key: "a", shift: true });
  assert.deepEqual(shortcutKeyParts(toggleAll.default), ["⇧", "O"]);
  assert.equal(eventMatchesBinding(press({ key: "o", shiftKey: true }), toggleAll.default), true);
  assert.equal(eventMatchesBinding(press({ key: "o" }), toggle.default), true);
  assert.equal(eventMatchesBinding(press({ key: "o", shiftKey: true }), toggle.default), false);
  assert.equal(eventMatchesBinding(press({ key: "n", shiftKey: true }), newest.default), true);
  assert.equal(eventMatchesBinding(press({ key: "n" }), newest.default), false);
  assert.equal(findShortcutConflict("toggleMessage", getBinding("toggleMessage")), null);
  assert.equal(findShortcutConflict("toggleAllMessages", getBinding("toggleAllMessages")), null);
  assert.equal(findShortcutConflict("latestMessage", getBinding("latestMessage")), null);
  assert.equal(findShortcutConflict("forwardMessage", getBinding("forwardMessage")), null);
  assert.equal(findShortcutConflict("openAttachment", getBinding("openAttachment")), null);
  assert.equal(findShortcutConflict("forwardMessage", { key: "e" })?.id, "archive");
});

test("composer Cc, Bcc, and discard chords do not collide", () => {
  const expectKey = (id: string, binding: { key: string; meta?: boolean; shift?: boolean }) => {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, "composer", id);
    assert.equal(item.default.key, binding.key, id);
    assert.equal(Boolean(item.default.meta), Boolean(binding.meta), id);
    assert.equal(Boolean(item.default.shift), Boolean(binding.shift), id);
    assert.equal(Boolean(item.default.alt), false, id);
    assert.equal(/Ctrl|Windows/i.test(item.label + item.description + formatShortcut(item.default)), false, id);
    assert.equal(findShortcutConflict(id, getBinding(id)), null, id);
  };

  expectKey("revealCc", { key: "c", meta: true, shift: true });
  expectKey("revealBcc", { key: "b", meta: true, shift: true });
  expectKey("discardDraft", { key: "d", meta: true, shift: true });
  assert.equal(formatShortcut(getBinding("revealCc")), "⇧⌘C");
  assert.equal(formatShortcut(getBinding("revealBcc")), "⇧⌘B");
  assert.equal(formatShortcut(getBinding("discardDraft")), "⇧⌘D");
  assert.deepEqual(shortcutKeyParts(getBinding("revealCc")), ["⇧", "⌘", "C"]);

  const close = SHORTCUTS.find((item) => item.id === "cancel");
  assert.equal(close?.label, "Unfocus composer");
  assert.match(close?.description ?? "", /stays open/);
  assert.equal(formatShortcut(close!.default), "⎋");
});

test("sidebar, account switcher, and context menu chords do not collide", () => {
  const expectKey = (
    id: string,
    section: string,
    binding: { key: string; meta?: boolean; shift?: boolean },
  ) => {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, section, id);
    assert.equal(item.default.key, binding.key, id);
    assert.equal(Boolean(item.default.meta), Boolean(binding.meta), id);
    assert.equal(Boolean(item.default.shift), Boolean(binding.shift), id);
    assert.equal(/Ctrl|Cmd|Windows/i.test(item.label + item.description + formatShortcut(item.default)), false, id);
    assert.equal(findShortcutConflict(id, getBinding(id)), null, id);
  };

  expectKey("focusSidebar", "sidebar", { key: "\\", meta: true });
  expectKey("sidebarNext", "sidebar", { key: "arrowdown" });
  expectKey("sidebarPrevious", "sidebar", { key: "arrowup" });
  expectKey("sidebarOpen", "sidebar", { key: "enter" });
  expectKey("sidebarCollapse", "sidebar", { key: "arrowleft" });
  expectKey("sidebarExpand", "sidebar", { key: "arrowright" });
  expectKey("openSidebarMenu", "sidebar", { key: "." });
  expectKey("openContextMenu", "thread", { key: "f10", shift: true });

  assert.match(SHORTCUTS.find((item) => item.id === "sidebarOpen")?.description ?? "", /thread list/);
  assert.match(SHORTCUTS.find((item) => item.id === "sidebarNext")?.description ?? "", /Type a name/);
  assert.equal(formatShortcut(getBinding("focusSidebar")), "⌘\\");
  assert.equal(formatShortcut(getBinding("openContextMenu")), "⇧F10");
  assert.deepEqual(shortcutKeyParts(getBinding("openContextMenu")), ["⇧", "F10"]);
  assert.deepEqual(shortcutKeyParts(getBinding("focusSidebar")), ["⌘", "\\"]);
  assert.equal(eventMatchesBinding(press({ key: "\\", metaKey: true }), getBinding("focusSidebar")), true);

  const expectInspector = (
    id: string,
    binding: { key: string; meta?: boolean },
  ) => {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, "inspector", id);
    assert.equal(item.default.key, binding.key, id);
    assert.equal(Boolean(item.default.meta), Boolean(binding.meta), id);
    assert.equal(Boolean(item.default.shift), false, id);
    assert.equal(/Ctrl|Cmd|Windows/i.test(item.label + item.description + formatShortcut(item.default)), false, id);
    assert.equal(findShortcutConflict(id, getBinding(id)), null, id);
  };

  expectInspector("inspectorNext", { key: "arrowdown" });
  expectInspector("inspectorPrevious", { key: "arrowup" });
  expectInspector("inspectorOpen", { key: "enter" });
  const focusInspector = SHORTCUTS.find((item) => item.id === "focusInspector");
  assert.ok(focusInspector);
  assert.equal(focusInspector.section, "inspector");
  assert.deepEqual(focusInspector.default, { key: "i", meta: true, shift: true });
  assert.equal(findShortcutConflict("focusInspector", getBinding("focusInspector")), null);
  assert.equal(findShortcutConflict("indent", getBinding("indent")), null);
  assert.equal(findShortcutConflict("outdent", getBinding("outdent")), null);
  assert.equal(findShortcutConflict("historyBack", getBinding("historyBack")), null);
  assert.equal(findShortcutConflict("historyForward", getBinding("historyForward")), null);
  assert.equal(formatShortcut(getBinding("indent")), "⌘]");
  assert.equal(formatShortcut(getBinding("outdent")), "⌘[");
  assert.equal(formatShortcut(getBinding("focusInspector")), "⇧⌘I");
  assert.deepEqual(shortcutKeyParts(getBinding("focusInspector")), ["⇧", "⌘", "I"]);
  assert.match(SHORTCUTS.find((item) => item.id === "focusInspector")?.description ?? "", /⎋/);
  assert.match(SHORTCUTS.find((item) => item.id === "inspectorNext")?.description ?? "", /J does the same/);
  assert.match(SHORTCUTS.find((item) => item.id === "inspectorPrevious")?.description ?? "", /K does the same/);
  assert.equal(eventMatchesBinding(press({ key: "i", metaKey: true, shiftKey: true }), getBinding("focusInspector")), true);
  assert.equal(eventMatchesBinding(press({ key: "]", metaKey: true }), getBinding("focusInspector")), false);
  assert.equal(eventMatchesBinding(press({ key: "[", metaKey: true }), getBinding("historyBack")), true);
  assert.equal(eventMatchesBinding(press({ key: "]", metaKey: true }), getBinding("historyForward")), true);
  assert.equal(eventMatchesBinding(press({ key: "F10", shiftKey: true }), getBinding("openContextMenu")), true);
  assert.equal(eventMatchesBinding(press({ key: "f10", shiftKey: true }), getBinding("openContextMenu")), true);
});

test("search mail is / and does not collide with keyboard help", () => {
  const search = SHORTCUTS.find((item) => item.id === "searchMail");
  const help = SHORTCUTS.find((item) => item.id === "keyboardHelp");
  const bar = SHORTCUTS.find((item) => item.id === "focusSearch");
  assert.ok(search);
  assert.ok(help);
  assert.ok(bar);
  assert.equal(search.section, "view");
  assert.equal(search.label, "Search mail");
  assert.equal(formatShortcut(search.default), "/");
  assert.deepEqual(shortcutKeyParts(search.default), ["/"]);
  assert.match(search.description, /↑↓/);
  assert.match(search.description, /↵/);
  assert.match(search.description, /⌘↵/);
  assert.match(search.description, /⎋/);
  assert.equal(/Ctrl|Windows/i.test(search.label + search.description + formatShortcut(search.default)), false);
  assert.equal(findShortcutConflict("searchMail", getBinding("searchMail")), null);
  assert.equal(eventMatchesBinding(press({ key: "/" }), search.default), true);
  assert.equal(eventMatchesBinding(press({ key: "/", shiftKey: true }), search.default), false);
  assert.equal(eventMatchesBinding(press({ key: "?" }), search.default), false);
  assert.equal(eventMatchesBinding(press({ key: "/", shiftKey: true }), help.default), true);
  assert.equal(eventMatchesBinding(press({ key: "k", metaKey: true }), bar.default), true);
  assert.equal(eventMatchesBinding(press({ key: "/" }), bar.default), false);
});

test("undo and focus toast use Mac keycaps and do not collide", () => {
  const undo = SHORTCUTS.find((item) => item.id === "undo");
  const redo = SHORTCUTS.find((item) => item.id === "redo");
  const focus = SHORTCUTS.find((item) => item.id === "focusToast");
  assert.ok(undo);
  assert.ok(redo);
  assert.ok(focus);
  assert.equal(undo.section, "thread");
  assert.equal(undo.label, "Undo last action");
  assert.match(undo.description, /text field/);
  assert.match(undo.description, /⌘Z/);
  assert.deepEqual(undo.default, { key: "z", meta: true });
  assert.equal(formatShortcut(undo.default), "⌘Z");
  assert.deepEqual(shortcutKeyParts(undo.default), ["⌘", "Z"]);
  assert.equal(focus.label, "Focus latest toast");
  assert.match(focus.description, /⇥/);
  assert.match(focus.description, /↵/);
  assert.match(focus.description, /⎋/);
  assert.deepEqual(focus.default, { key: "z" });
  assert.equal(formatShortcut(focus.default), "Z");
  assert.equal(formatShortcut(redo.default), "⇧⌘Z");
  assert.equal(/Ctrl|Windows/i.test(undo.label + undo.description + focus.label + focus.description), false);
  assert.equal(findShortcutConflict("undo", getBinding("undo")), null);
  assert.equal(findShortcutConflict("focusToast", getBinding("focusToast")), null);
  assert.equal(findShortcutConflict("redo", getBinding("redo")), null);
  assert.equal(eventMatchesBinding(press({ key: "z", metaKey: true }), undo.default), true);
  assert.equal(eventMatchesBinding(press({ key: "z" }), undo.default), false);
  assert.equal(eventMatchesBinding(press({ key: "z" }), focus.default), true);
  assert.equal(eventMatchesBinding(press({ key: "z", metaKey: true }), focus.default), false);
});

test("composer menus open from Mac chords and do not collide", () => {
  const expectMenu = (id: string, key: string, glyph: string) => {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, "composer", id);
    assert.deepEqual(item.default, { key, meta: true, alt: true });
    assert.equal(formatShortcut(item.default), glyph);
    assert.deepEqual(shortcutKeyParts(item.default), ["⌥", "⌘", glyph.slice(-1)]);
    assert.equal(/Ctrl|Windows/i.test(item.label + item.description + formatShortcut(item.default)), false);
    assert.match(item.description, /J and K/);
    assert.equal(findShortcutConflict(id as never, getBinding(id as never)), null);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true, altKey: true }), item.default), true);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true }), item.default), false);
  };
  expectMenu("openTextSize", "t", "⌥⌘T");
  expectMenu("openTextColor", "h", "⌥⌘H");
  expectMenu("openReplyMode", "y", "⌥⌘Y");
  expectMenu("openHubSpot", "u", "⌥⌘U");

  for (const [id, key] of [
    ["openGrok", "g"],
    ["openMuse", "m"],
    ["openSlack", "s"],
    ["openLinear", "l"],
  ] as const) {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, "thread", id);
    assert.deepEqual(item.default, { key, meta: true, shift: true });
    assert.equal(formatShortcut(item.default), `⇧⌘${key.toUpperCase()}`);
    assert.equal(findShortcutConflict(id, getBinding(id)), null);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true, shiftKey: true }), item.default), true);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true }), item.default), false);
  }

  for (const [id, key, glyph] of [
    ["formatBold", "b", "⌘B"],
    ["formatItalic", "i", "⌘I"],
    ["formatUnderline", "u", "⌘U"],
  ] as const) {
    const item = SHORTCUTS.find((shortcut) => shortcut.id === id);
    assert.ok(item, id);
    assert.equal(item.section, "composer");
    assert.deepEqual(item.default, { key, meta: true });
    assert.equal(formatShortcut(item.default), glyph);
    assert.equal(/Ctrl|Windows/i.test(item.label + item.description + formatShortcut(item.default)), false);
    assert.equal(findShortcutConflict(id, getBinding(id)), null);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true }), item.default), true);
    assert.equal(eventMatchesBinding(press({ key, metaKey: true, shiftKey: true }), item.default), false);
  }

  const link = SHORTCUTS.find((shortcut) => shortcut.id === "formatLink");
  const search = SHORTCUTS.find((shortcut) => shortcut.id === "focusSearch");
  assert.ok(link);
  assert.ok(search);
  assert.equal(link.section, "composer");
  assert.deepEqual(link.default, { key: "k", meta: true, shift: true });
  assert.equal(formatShortcut(link.default), "⇧⌘K");
  assert.deepEqual(search.default, { key: "k", meta: true });
  assert.equal(formatShortcut(search.default), "⌘K");
  assert.equal(findShortcutConflict("formatLink", getBinding("formatLink")), null);
  assert.equal(findShortcutConflict("focusSearch", getBinding("focusSearch")), null);
  assert.equal(eventMatchesBinding(press({ key: "k", metaKey: true, shiftKey: true }), link.default), true);
  assert.equal(eventMatchesBinding(press({ key: "k", metaKey: true }), link.default), false);
  assert.equal(eventMatchesBinding(press({ key: "k", metaKey: true }), search.default), true);
  assert.equal(eventMatchesBinding(press({ key: "k", metaKey: true, shiftKey: true }), search.default), false);
});

test("copy thread link is ⇧⌘C and only shares its chord with Show Cc, which owns it inside the composer", () => {
  const copy = SHORTCUTS.find((item) => item.id === "copyThreadLink");
  assert.ok(copy);
  assert.equal(copy.section, "thread");
  assert.deepEqual(copy.default, { key: "c", meta: true, shift: true });
  assert.equal(formatShortcut(copy.default), "⇧⌘C");
  assert.match(copy.description, /composer/);
  const same = SHORTCUTS.filter(
    (item) =>
      item.id !== copy.id &&
      item.default.key === "c" &&
      Boolean(item.default.meta) &&
      Boolean(item.default.shift) &&
      !item.default.alt &&
      !item.default.ctrl,
  );
  assert.deepEqual(same.map((item) => item.id), ["revealCc"]);
  // The two are declared contextual peers, so rebinding either one does not raise a false conflict.
  assert.equal(findShortcutConflict("copyThreadLink", copy.default), null);
  assert.equal(findShortcutConflict("revealCc", copy.default), null);
});

test("copy thread link answers to Ctrl+Shift+C off the Mac and Cmd+Shift+C on it", () => {
  const copy = SHORTCUTS.find((item) => item.id === "copyThreadLink")!;
  const mac = /Mac|iPhone|iPod|iPad/i.test(globalThis.navigator?.platform ?? "");
  const event = (mods: { meta?: boolean; ctrl?: boolean }) =>
    ({ key: "C", metaKey: Boolean(mods.meta), ctrlKey: Boolean(mods.ctrl), shiftKey: true, altKey: false }) as KeyboardEvent;
  assert.equal(eventMatchesBinding(event(mac ? { meta: true } : { ctrl: true }), copy.default), true);
  assert.equal(eventMatchesBinding({ ...event({}), metaKey: false, ctrlKey: false } as KeyboardEvent, copy.default), false);
});
