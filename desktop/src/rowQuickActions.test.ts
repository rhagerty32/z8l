import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assignRowQuick,
  DEFAULT_ROW_QUICK,
  quickMeta,
  ROW_QUICK_ACTIONS,
  sanitizeRowQuick,
  type QuickThread,
} from "./rowQuickActions.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(here, file), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const thread = (over: Partial<QuickThread> = {}): QuickThread => ({ mailbox: "inbox", unread: true, pinned: false, muted: false, ...over });

test("default pill is archive left, To do right, top-right corner, ••• last", () => {
  assert.deepEqual(DEFAULT_ROW_QUICK, { left: "archive", right: "todo", side: "right", more: "end" });
  assert.deepEqual(sanitizeRowQuick(undefined), DEFAULT_ROW_QUICK);
  assert.deepEqual(sanitizeRowQuick(null), DEFAULT_ROW_QUICK);
  assert.deepEqual(sanitizeRowQuick("archive"), DEFAULT_ROW_QUICK);
});

test("legacy top/bottom prefs migrate to left/right, preserving order", () => {
  assert.deepEqual(sanitizeRowQuick({ top: "pin", bottom: "read" }), { left: "pin", right: "read", side: "right", more: "end" });
  assert.deepEqual(sanitizeRowQuick({ top: "none", bottom: "trash" }), { left: "none", right: "trash", side: "right", more: "end" });
  // New keys win over legacy ones when both are present.
  assert.deepEqual(
    sanitizeRowQuick({ top: "pin", bottom: "read", left: "mute", right: "spam", side: "left", more: "start" }),
    { left: "mute", right: "spam", side: "left", more: "start" },
  );
});

test("unknown ids fall back per slot; a duplicate right becomes none; bad side/more default", () => {
  assert.deepEqual(sanitizeRowQuick({ left: "bogus", right: 7 }), DEFAULT_ROW_QUICK);
  assert.deepEqual(sanitizeRowQuick({ left: "pin", right: "bogus" }), { ...DEFAULT_ROW_QUICK, left: "pin" });
  assert.deepEqual(sanitizeRowQuick({ left: "trash", right: "trash" }), { ...DEFAULT_ROW_QUICK, left: "trash", right: "none" });
  assert.deepEqual(sanitizeRowQuick({ left: "none", right: "none", side: "middle", more: "middle" }), {
    left: "none",
    right: "none",
    side: "right",
    more: "end",
  });
});

test("picking the other slot's action swaps instead of duplicating", () => {
  assert.deepEqual(assignRowQuick(DEFAULT_ROW_QUICK, "right", "archive"), { ...DEFAULT_ROW_QUICK, left: "todo", right: "archive" });
  assert.deepEqual(assignRowQuick(DEFAULT_ROW_QUICK, "left", "read"), { ...DEFAULT_ROW_QUICK, left: "read" });
  assert.deepEqual(assignRowQuick(DEFAULT_ROW_QUICK, "left", "none"), { ...DEFAULT_ROW_QUICK, left: "none" });
  const empty = { left: "none", right: "none", side: "left", more: "start" } as const;
  assert.deepEqual(assignRowQuick(empty, "right", "none"), empty);
});

test("every option resolves, and every binding exists in the keymap", () => {
  const keymap = read("shortcuts.ts");
  for (const option of ROW_QUICK_ACTIONS) {
    const meta = quickMeta(option.id, thread());
    if (option.id === "none") {
      assert.equal(meta, null);
      continue;
    }
    assert.ok(meta, option.id);
    if (meta.binding) assert.match(keymap, new RegExp(`id: "${meta.binding}"`), `${option.id} -> ${meta.binding}`);
  }
});

test("archive follows the right-click menu rules", () => {
  assert.equal(quickMeta("archive", thread())?.label, "Archive");
  assert.equal(quickMeta("archive", thread({ mailbox: "sent" }))?.label, "Archive");
  const back = quickMeta("archive", thread({ mailbox: "archive" }));
  assert.equal(back?.label, "Move to Inbox");
  assert.equal(back?.run, "archive");
  for (const mailbox of ["trash", "spam", "drafts"] as const) {
    const meta = quickMeta("archive", thread({ mailbox }));
    assert.equal(meta?.disabled, true, mailbox);
    assert.equal(meta?.run, "none", mailbox);
    assert.match(meta?.label ?? "", /^Can\u2019t archive from /);
  }
  // Archive lives in the menu Move submenu now; To do matches the top-right button labels.
  assert.match(read("components/ConversationActionsMenu.tsx"), /bulkMove\(conversation\.id, folder\.id/);
  assert.match(read("components/ConversationActionsMenu.tsx"), /bulkToggleTodo/);
  assert.match(read("components/ConversationActionsMenu.tsx"), /\+ To do/);
});

test("read flips with the thread, using the mark read and unread shortcuts", () => {
  assert.deepEqual([quickMeta("read", thread())?.label, quickMeta("read", thread())?.run], ["Mark as read", "markRead"]);
  assert.deepEqual([quickMeta("read", thread({ unread: false }))?.label, quickMeta("read", thread({ unread: false }))?.run], ["Mark as unread", "markUnread"]);
  assert.equal(quickMeta("read", thread())?.binding, "markRead");
  assert.equal(quickMeta("read", thread({ unread: false }))?.binding, "markUnread");
});

test("spam, trash, remind, pin and mute resolve per mailbox and state", () => {
  assert.equal(quickMeta("spam", thread())?.tone, "danger");
  assert.equal(quickMeta("spam", thread({ mailbox: "spam" }))?.label, "Not spam");
  assert.equal(quickMeta("spam", thread({ mailbox: "spam" }))?.tone, undefined);
  assert.equal(quickMeta("spam", thread({ mailbox: "trash" }))?.disabled, true);
  assert.equal(quickMeta("trash", thread())?.label, "Delete");
  assert.equal(quickMeta("trash", thread({ mailbox: "trash" }))?.label, "Delete forever");
  assert.equal(quickMeta("remind", thread({ mailbox: "trash" }))?.disabled, true);
  assert.equal(quickMeta("remind", thread({ mailbox: "spam" }))?.disabled, true);
  assert.equal(quickMeta("remind", thread())?.run, "remind");
  assert.deepEqual([quickMeta("pin", thread())?.label, quickMeta("pin", thread())?.on], ["Pin", undefined]);
  assert.deepEqual([quickMeta("pin", thread({ pinned: true }))?.label, quickMeta("pin", thread({ pinned: true }))?.on], ["Unpin", true]);
  assert.deepEqual([quickMeta("mute", thread())?.label, quickMeta("mute", thread({ muted: true }))?.label], ["Mute notifications", "Unmute notifications"]);
});

test("the unread accent options are untouched (Yellow FFE374 is Spot's brand yellow)", () => {
  assert.doesNotMatch(read("rowQuickActions.ts"), /FFE374/i);
});

test("buttons reuse the shared thread actions and never talk to Gmail themselves", () => {
  const src = read("components/RowQuickActions.tsx");
  for (const fn of ["bulkArchive", "bulkMarkRead", "bulkMarkUnread", "bulkSpam", "bulkTrash", "bulkToggleTodo", "alignPin", "alignMute", "idsTouching"]) {
    assert.match(src, new RegExp(`\\b${fn}\\b`), fn);
  }
  assert.match(src, /from "\.\.\/threadBulk"/);
  assert.doesNotMatch(src, /batchModify|modifyThread|window\.z8l|ipcRenderer|actions\(\)/, "go through threadBulk, not Gmail or IPC");
});

test("access: not in the tab order, labelled, grouped, and shown on the row only", () => {
  const src = read("components/RowQuickActions.tsx");
  assert.match(src, /role="group"\s+aria-label="Hover actions"/);
  assert.match(src, /tabIndex=\{-1\}/);
  assert.match(src, /aria-label=\{label\}/);
  assert.match(src, /aria-disabled=/);
  assert.match(src, /onPointerDown=\{\(event\) => event\.stopPropagation\(\)\}/);
  assert.match(src, /onDoubleClick=\{\(event\) => event\.stopPropagation\(\)\}/);
  const list = read("components/ConversationList.tsx");
  assert.equal((list.match(/<RowQuickActions\b/g) ?? []).length, 1, "one mount: the conversation row, not the pinned tiles");
  const row = list.slice(list.indexOf("const ConversationRow = memo"));
  assert.match(row, /<RowQuickActions conversation=\{conversation\} more=\{<OverflowMoreButton/);
  const pinTile = list.slice(0, list.indexOf("const ConversationRow = memo"));
  assert.doesNotMatch(pinTile, /<RowQuickActions/);
});

test("the pref is stored under z8l.rowQuickActions", () => {
  assert.match(read("appPrefs.ts"), /rowQuickActions: "z8l\.rowQuickActions"/);
  assert.match(read("appPrefs.ts"), /rowQuickActions: DEFAULT_ROW_QUICK/);
});

test("layout: one pill over the top corner, no hover rule changes row geometry", () => {
  const css = strip(read("index.css"));
  assert.match(css, /\.conv-row>\.conv-hover-cluster\{[^}]*position:absolute/);
  assert.match(css, /\.conv-row>\.conv-hover-cluster\{[^}]*flex-direction:row/);
  assert.match(css, /\.conv-row>\.conv-hover-cluster\.is-side-right\{right:8px;left:auto\}/);
  assert.match(css, /\.conv-row>\.conv-hover-cluster\.is-side-left\{left:8px;right:auto\}/);
  assert.match(css, /\.list-pane\.is-sidebar-closed \.conv-row>\.conv-hover-cluster\.is-side-right\{right:30px\}/);
  assert.match(css, /\.conv-hover-cluster \.conv-quick-btn,\.conv-hover-cluster \.conv-more\[data-row-action="more"\]\{[^}]*width:24px;height:24px/);
  const geometry = /\b(?:width|height|min-width|min-height|margin[a-z-]*|padding[a-z-]*|border(?:-width)?|display|position|top|left|right|bottom|flex[a-z-]*|grid[a-z-]*|gap|line-height|font-size|font-weight|letter-spacing)\s*:/;
  for (const m of css.matchAll(/([^{}]*\.conv-row:hover[^{}]*|[^{}]*\.conv-hover-cluster:focus-within[^{}]*|[^{}]*\.conv-row\.is-actions-open[^{}]*|[^{}]*\.conv-row\.is-quick-hot[^{}]*)\{([^}]*)\}/g)) {
    if (!/conv-hover-cluster|tl-time|unread-dot/.test(m[1])) continue;
    assert.doesNotMatch(m[2], geometry, `${m[1].trim()} must not change geometry`);
  }
  // The time crossfades only where the pill replaces it; the dot stays put.
  assert.match(css, /\.conv-row\[data-hover-replaces-time\]:hover \.tl-time,[^}]*\{opacity:0\}/);
  assert.match(css, /\.conv-row:hover>\.unread-dot,\.conv-row\.is-quick-hot>\.unread-dot\{opacity:var\(--unread-dot-opacity,1\)\}/);
});

test("reveal: hover only, hidden on the j/k focused row while the keyboard is the last input", () => {
  const css = strip(read("index.css"));
  assert.match(css, /\.conv-row:hover>\.conv-hover-cluster,\.conv-row\.is-quick-hot>\.conv-hover-cluster\{opacity:1;visibility:visible;pointer-events:auto/);
  assert.match(css, /\.conv-row\.is-actions-open>\.conv-hover-cluster,\.conv-row>\.conv-hover-cluster:focus-within\{opacity:1/);
  assert.doesNotMatch(css, /is-quick-cooldown/);
  assert.match(css, /:root\[data-list-input="key"\] \.conv-row:hover:focus-visible:not\(\.is-actions-open\)>\.conv-hover-cluster\{opacity:0/);
  assert.match(css, /:root\[data-list-input="key"\] \.conv-row\[data-hover-replaces-time\]:hover:focus-visible:not\(\.is-actions-open\) \.tl-time\{opacity:1\}/);
  assert.match(css, /\.conv-row:has\(\.name-rename\)>\.conv-hover-cluster/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.conv-row>\.conv-hover-cluster,\.conv-row \.tl-time\{transition:none\}/);
  const input = read("rowQuickInput.ts");
  assert.match(input, /dataset\.listInput/);
  assert.match(input, /"keydown"/);
  assert.match(input, /"pointermove"/);
  assert.match(input, /holdQuickRow/);
  assert.match(read("components/RowQuickActions.tsx"), /holdQuickRow\(event\.clientX, event\.clientY\)/);
  assert.doesNotMatch(read("components/RowQuickActions.tsx"), /is-quick-cooldown/);
});

test("settings: thread list page keeps sort, clicks and Customize", () => {
  const general = read("components/SettingsGeneral.tsx");
  const threads = read("components/SettingsThreadList.tsx");
  assert.equal(general.includes("SettingsRowQuick"), false);
  assert.equal(general.includes("Double-click a thread"), false);
  assert.ok(threads.indexOf("Inbox sort") < threads.indexOf("Double-click a thread"));
  assert.ok(threads.indexOf("Middle-click a thread") > threads.indexOf("Double-click a thread"));
  assert.ok(threads.indexOf("Customize thread appearance") > threads.indexOf("Middle-click a thread"));
  assert.equal(threads.includes("SettingsRowQuick"), false);
  assert.match(read("components/ThreadRowEditor.tsx"), /Hover actions/);
  assert.match(read("components/ThreadRowEditor.tsx"), /Density/);
});
