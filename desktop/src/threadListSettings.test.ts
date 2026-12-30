import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DEFAULT_THREAD_LIST,
  THREAD_LIST_PRESETS,
  THREAD_LIST_ROW_KEYS,
  TL_PREVIEW_MIN,
  applyThreadListPreset,
  changedFromBase,
  matchingPreset,
  migrateThreadList,
  patchThreadList,
  resetThreadList,
  rowShape,
  sanitizeThreadList,
  threadRowGeometry,
  threadRowHeight,
  threadsOnScreen,
  truncateLine,
  type ThreadListPreset,
} from "./threadListSettings.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Classic is the default and matches the handoff table", () => {
  assert.equal(DEFAULT_THREAD_LIST.preset, "classic");
  assert.deepEqual(THREAD_LIST_PRESETS.classic, {
    topLine: "sender",
    secondary: "withPreview",
    preview: 1,
    time: "end",
    density: "default",
    unread: "both",
    avatars: false,
    attachmentCount: true,
    replyCount: true,
  });
});

test("preset table: Subject first, Compact, Conversation", () => {
  assert.deepEqual(
    [THREAD_LIST_PRESETS.subjectFirst.topLine, THREAD_LIST_PRESETS.subjectFirst.secondary, THREAD_LIST_PRESETS.subjectFirst.time],
    ["subject", "ownLine", "inline"],
  );
  const compact = THREAD_LIST_PRESETS.compact;
  assert.deepEqual([compact.secondary, compact.preview, compact.density, compact.replyCount], ["topLine", 0, "compact", false]);
  const convo = THREAD_LIST_PRESETS.conversation;
  assert.deepEqual([convo.secondary, convo.preview, convo.avatars], ["hidden", 2, true]);
});

test("a preset writes every row key", () => {
  let tl = patchThreadList(DEFAULT_THREAD_LIST, { density: "comfy", avatars: true, unread: "dot", time: "inline" });
  for (const id of Object.keys(THREAD_LIST_PRESETS) as ThreadListPreset[]) {
    tl = applyThreadListPreset(tl, id);
    assert.equal(tl.preset, id);
    for (const key of THREAD_LIST_ROW_KEYS) assert.equal(tl[key], THREAD_LIST_PRESETS[id][key], `${id}.${key}`);
  }
});

test("changing any row key switches to Custom and keeps the values", () => {
  for (const [key, value] of [
    ["topLine", "subject"],
    ["secondary", "hidden"],
    ["preview", 2],
    ["time", "inline"],
    ["density", "comfy"],
    ["unread", "bold"],
    ["avatars", true],
    ["attachmentCount", false],
    ["replyCount", false],
  ] as const) {
    const next = patchThreadList(DEFAULT_THREAD_LIST, { [key]: value });
    assert.equal(next.preset, "custom", key);
    assert.equal(next.customBase, "classic");
    assert.equal(next[key], value);
  }
});

test("setting a key to the value it already has stays on the preset", () => {
  const next = patchThreadList(applyThreadListPreset(DEFAULT_THREAD_LIST, "compact"), { density: "compact" });
  assert.equal(next.preset, "compact");
});

test("Custom remembers the preset it started from; Reset returns to Classic", () => {
  const start = applyThreadListPreset(DEFAULT_THREAD_LIST, "conversation");
  const custom = patchThreadList(patchThreadList(start, { density: "comfy" }), { replyCount: false });
  assert.equal(custom.preset, "custom");
  assert.equal(custom.customBase, "conversation");
  assert.deepEqual([...changedFromBase(custom)].sort(), ["density", "replyCount"]);
  const reset = resetThreadList(custom);
  assert.equal(reset.preset, "classic");
  assert.equal(matchingPreset(reset), "classic");
  assert.equal(changedFromBase(reset).size, 0);
});

test("S5: Classic + comfy, avatars on, no reply count marks those three", () => {
  const tl = patchThreadList(DEFAULT_THREAD_LIST, { density: "comfy", avatars: true, replyCount: false });
  assert.deepEqual([...changedFromBase(tl)].sort(), ["avatars", "density", "replyCount"]);
  assert.equal(threadRowHeight(tl), 64);
});

test("picking Custom keeps the current values", () => {
  const compact = applyThreadListPreset(DEFAULT_THREAD_LIST, "compact");
  const custom = applyThreadListPreset(compact, "custom");
  assert.equal(custom.preset, "custom");
  assert.equal(custom.customBase, "compact");
  for (const key of THREAD_LIST_ROW_KEYS) assert.equal(custom[key], compact[key]);
});

test("unread background is not a preset key", () => {
  const off = patchThreadList(DEFAULT_THREAD_LIST, { unreadFill: false });
  assert.equal(off.preset, "classic");
  assert.equal(applyThreadListPreset(off, "compact").unreadFill, false);
});

test("migration from Appearance keeps the old unread switches", () => {
  assert.deepEqual(migrateThreadList({}), DEFAULT_THREAD_LIST);
  const both = migrateThreadList({ unreadShowDot: true, unreadBold: true, unreadShowBackground: false });
  assert.equal(both.unread, "both");
  assert.equal(both.preset, "classic");
  assert.equal(both.unreadFill, false);
  const dot = migrateThreadList({ unreadShowDot: true, unreadBold: false, unreadShowBackground: true });
  assert.equal(dot.unread, "dot");
  assert.equal(dot.unreadFill, true);
  assert.equal(dot.preset, "custom");
  assert.equal(dot.customBase, "classic");
  assert.equal(migrateThreadList({ unreadShowDot: false, unreadBold: true }).unread, "bold");
  assert.equal(migrateThreadList({ unreadShowDot: false, unreadBold: false }).unread, "dot");
});

test("sanitize drops junk and falls back to Classic values", () => {
  const tl = sanitizeThreadList({ preset: "nope", preview: 7, density: "comfy", avatars: "yes", extra: 1 });
  assert.equal(tl.preset, "classic");
  assert.equal(tl.preview, 1);
  assert.equal(tl.density, "comfy");
  assert.equal(tl.avatars, false);
  assert.equal("extra" in tl, false);
  assert.deepEqual(sanitizeThreadList(null), DEFAULT_THREAD_LIST);
});

test("row heights match the measured density table", () => {
  const table: Record<ThreadListPreset, [number[], number[]]> = {
    classic: [[44, 52, 64], [32, 40, 48]],
    subjectFirst: [[64, 72, 84], [48, 56, 64]],
    compact: [[32, 36, 40], [28, 32, 40]],
    conversation: [[60, 68, 80], [44, 52, 60]],
  };
  for (const id of Object.keys(table) as ThreadListPreset[]) {
    (["compact", "default", "comfy"] as const).forEach((density, i) => {
      const row = { ...THREAD_LIST_PRESETS[id], density };
      assert.equal(threadRowHeight(row), table[id][0][i], `${id} ${density}`);
      assert.equal(threadRowHeight(row, true), table[id][1][i], `${id} ${density} wide`);
    });
  }
});

test("row padding is symmetric: content plus two pads is the height", () => {
  assert.equal(threadRowGeometry(THREAD_LIST_PRESETS.classic).pad, 8);
  assert.equal(threadRowGeometry({ ...THREAD_LIST_PRESETS.classic, density: "compact" }).pad, 5);
  assert.equal(threadRowGeometry({ ...THREAD_LIST_PRESETS.classic, density: "comfy" }).pad, 12);
  assert.equal(threadRowGeometry(THREAD_LIST_PRESETS.subjectFirst).pad, 9);
  assert.equal(threadRowGeometry(THREAD_LIST_PRESETS.compact).pad, 8);
  assert.equal(threadRowGeometry(THREAD_LIST_PRESETS.conversation).pad, 8);
  assert.equal(threadRowGeometry(THREAD_LIST_PRESETS.classic, true).pad, 11);
});

test("threads on screen in a 716 px list", () => {
  const n = (id: ThreadListPreset) => threadsOnScreen(716, threadRowHeight(THREAD_LIST_PRESETS[id]));
  assert.deepEqual([n("classic"), n("subjectFirst"), n("compact"), n("conversation")], [12, 9, 20, 9]);
  assert.equal(threadsOnScreen(716, threadRowHeight({ ...THREAD_LIST_PRESETS.classic, density: "comfy" })), 10);
  assert.equal(threadsOnScreen(716, 0), 0);
});

test("custom mixes get a shape: own-line subject with a two-line preview", () => {
  assert.deepEqual(rowShape({ topLine: "sender", secondary: "ownLine", preview: 2 }), { oneLine: false, blocks: 3, lines: 4 });
  assert.deepEqual(rowShape({ topLine: "sender", secondary: "topLine", preview: 1 }), { oneLine: true, blocks: 1, lines: 1 });
  assert.deepEqual(rowShape({ topLine: "sender", secondary: "withPreview", preview: 0 }), { oneLine: false, blocks: 2, lines: 2 });
  assert.ok(threadRowHeight({ ...DEFAULT_THREAD_LIST, secondary: "ownLine", preview: 2 }) > 72);
});

test("truncation: the preview gives way first and fills what is left", () => {
  const r = truncateLine({ line: 300, fixed: 40, sender: 0, subject: 120, preview: 400 });
  assert.equal(r.subject, 120);
  assert.equal(r.preview, 300 - 40 - 120 - 8);
});

test("truncation: a preview under 24 px hides instead of showing a lone ellipsis", () => {
  const r = truncateLine({ line: 200, fixed: 40, sender: 0, subject: 140, preview: 300 });
  assert.equal(r.subject, 140);
  assert.equal(r.preview, 0);
  assert.ok(200 - 40 - 140 - 8 < TL_PREVIEW_MIN);
});

test("truncation: then the subject, and the sender last", () => {
  const r = truncateLine({ line: 200, fixed: 40, sender: 0, subject: 400, preview: 300 });
  assert.deepEqual(r, { sender: 0, subject: 160, preview: 0 });
  const tiny = truncateLine({ line: 100, fixed: 40, sender: 200, subject: 100, preview: 0 });
  assert.deepEqual(tiny, { sender: 60, subject: 0, preview: 0 });
});

test("truncation: one-line rows cap the sender at 140 so the subject stays", () => {
  const r = truncateLine({ line: 352 - 42, fixed: 60, sender: 260, subject: 200, preview: 0, senderCap: 140 });
  assert.equal(r.sender, 140);
  assert.ok(r.subject > 0);
});

test("CSS keeps the same truncation order", () => {
  const css = read("./index.css");
  assert.match(css, /\.tl-preview \{[^}]*flex: 0 100 auto;/);
  assert.match(css, /@container \(max-width: 23\.99px\)/);
  assert.match(css, /\.tl-subject\.conv-title \{[^}]*flex: 0 1 auto;/);
  assert.match(css, /\.tl-sender \{[^}]*flex: 0 1 auto;/);
  assert.doesNotMatch(css, /\.tl-sender\{max-width:140px\}/);
  assert.match(css, /grid-template-columns: 176px minmax\(0, 1fr\) auto 64px;/);
});

test("Appearance no longer has thread-row settings; Thread list sits under Appearance", () => {
  const theme = read("./components/SettingsTheme.tsx");
  for (const gone of ["unreadShowDot", "unreadShowBackground", "unreadBold", "Unread dot", "Bold unread text", 'kicker="Thread list"', "UnreadPreview"]) {
    assert.equal(theme.includes(gone), false, `Appearance still has ${gone}`);
  }
  const sidebar = read("./components/SettingsSidebar.tsx");
  const order = [...sidebar.matchAll(/\{ id: "(\w+)", label:/g)].map((m) => m[1]);
  assert.equal(order[order.indexOf("theme") + 1], "threadlist");
  const prefs = read("./appPrefs.ts");
  assert.equal(/persistBool\(PREF_KEYS\.unread(ShowDot|ShowBackground|Bold)/.test(prefs), false);
  assert.match(prefs, /threadList: "z8l\.threadList"/);
});
