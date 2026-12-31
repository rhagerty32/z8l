import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_ROW_LAYOUT,
  ROW_LAYOUT_PRESETS,
  addSpacer,
  hoverClusterReplacesTime,
  hoverLanesFromSlots,
  itemVisible,
  layoutEquals,
  layoutFromThreadList,
  layoutRowHeight,
  legacyKeysFromLayout,
  matchingLayoutPreset,
  moveHoverAction,
  moveRowItem,
  normalizeThreadRowLayout,
  normalizeThreadRowLayoutPref,
  removeSpacer,
  setItemForm,
  slotsFromHoverLanes,
} from "./threadRowLayout.ts";
import { THREAD_LIST_PRESETS, sanitizeThreadList } from "./threadListSettings.ts";

test("normalizer drops unknowns and dupes, fixes bad forms, fills missing into hidden", () => {
  const layout = normalizeThreadRowLayout({
    top: ["sender:bogus", "sender:name", "nope", "spacer", "time", 42],
    middle: ["subject:wrap"],
    hidden: ["spacer", "preview:9"],
  });
  assert.deepEqual(layout.top, ["sender:name", "spacer", "time"]);
  assert.deepEqual(layout.middle, ["subject:wrap"]);
  assert.ok(!layout.hidden.includes("spacer"));
  assert.ok(layout.hidden.includes("preview:1"));
  // Every non-spacer item placed exactly once.
  const ids = [...layout.top, ...layout.middle, ...layout.bottom, ...layout.hidden]
    .map((e) => e.split(":")[0])
    .filter((id) => id !== "spacer");
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 12);
});

test("normalizer on junk is the Classic layout", () => {
  assert.ok(layoutEquals(normalizeThreadRowLayout(null), DEFAULT_ROW_LAYOUT));
  assert.ok(layoutEquals(normalizeThreadRowLayout("x"), DEFAULT_ROW_LAYOUT));
});

test("identity rule: sender and subject cannot both hide", () => {
  const layout = normalizeThreadRowLayout({ top: ["time"], hidden: ["sender:name", "subject:truncate"] });
  assert.ok(itemVisible(layout, "subject"));
  const moved = moveRowItem(
    normalizeThreadRowLayout({ top: ["sender:name"], hidden: ["subject:truncate"] }),
    "top",
    0,
    "hidden",
    0,
  );
  assert.equal(moved.ok, false);
  assert.match(moved.reason ?? "", /both be hidden/);
  // Hiding one is fine while the other shows.
  const ok = moveRowItem(DEFAULT_ROW_LAYOUT, "middle", 0, "hidden", 0);
  assert.equal(ok.ok, true);
  assert.ok(!itemVisible(ok.layout, "subject"));
});

test("presets are valid layouts and match themselves", () => {
  for (const [id, layout] of Object.entries(ROW_LAYOUT_PRESETS)) {
    assert.ok(layoutEquals(normalizeThreadRowLayout(layout), layout), id);
    assert.equal(matchingLayoutPreset(layout), id);
  }
  const dragged = moveRowItem(DEFAULT_ROW_LAYOUT, "top", 3, "bottom", 0).layout;
  assert.equal(matchingLayoutPreset(dragged), null);
});

test("spacers repeat, never hide, and remove cleanly", () => {
  let layout = addSpacer(DEFAULT_ROW_LAYOUT, "middle");
  layout = addSpacer(layout, "middle");
  assert.equal(layout.middle.filter((e) => e === "spacer").length, 2);
  const at = layout.middle.indexOf("spacer");
  assert.equal(moveRowItem(layout, "middle", at, "hidden", 0).ok, false);
  layout = removeSpacer(layout, "middle", at);
  assert.equal(layout.middle.filter((e) => e === "spacer").length, 1);
  assert.equal(addSpacer(layout, "hidden"), layout);
});

test("forms change in place", () => {
  const layout = setItemForm(DEFAULT_ROW_LAYOUT, "preview", "2");
  assert.ok(layout.middle.includes("preview:2"));
  assert.equal(setItemForm(layout, "preview", "bogus").middle.includes("preview:1"), true);
});

test("migration derives each preset's layout from its old keys", () => {
  for (const id of ["classic", "subjectFirst", "compact", "conversation"] as const) {
    const tl = sanitizeThreadList({ preset: id, customBase: id, unreadFill: false, ...THREAD_LIST_PRESETS[id] });
    const layout = layoutFromThreadList(tl);
    assert.equal(matchingLayoutPreset(layout), id, `${id}: ${JSON.stringify(layout)}`);
  }
});

test("migration keeps a custom mix recognizable", () => {
  const tl = sanitizeThreadList({
    preset: "custom",
    customBase: "classic",
    unreadFill: true,
    topLine: "sender",
    secondary: "ownLine",
    preview: 2,
    time: "inline",
    density: "comfy",
    unread: "bold",
    avatars: true,
    attachmentCount: false,
    replyCount: true,
  });
  const layout = layoutFromThreadList(tl);
  assert.ok(itemVisible(layout, "avatar"));
  assert.ok(!itemVisible(layout, "unreadDot"));
  assert.ok(!itemVisible(layout, "attachmentCount"));
  assert.ok(layout.bottom.includes("preview:2"));
  const legacy = legacyKeysFromLayout(layout);
  assert.equal(legacy.avatars, true);
  assert.equal(legacy.preview, 2);
  assert.equal(legacy.time, "inline");
});

test("hover lanes are Left / Right / Hidden, one action per visible slot", () => {
  const lanes = hoverLanesFromSlots({ left: "archive", right: "todo", side: "right", more: "end" });
  assert.deepEqual(lanes.left, ["archive"]);
  assert.deepEqual(lanes.right, ["todo"]);
  assert.ok(!lanes.hidden.includes("archive") && !lanes.hidden.includes("todo"));
  // Left <-> Right swaps.
  const swapped = moveHoverAction(lanes, "left", 0, "right", 0).lanes;
  assert.deepEqual([swapped.left, swapped.right], [["todo"], ["archive"]]);
  // Hidden onto an occupied slot replaces it; the occupant returns to Hidden.
  const pinAt = lanes.hidden.indexOf("pin");
  const replaced = moveHoverAction(lanes, "hidden", pinAt, "left", 0).lanes;
  assert.deepEqual(replaced.left, ["pin"]);
  assert.ok(replaced.hidden.includes("archive"));
  // Hiding leaves the slot empty; slots carry side/more through.
  const one = moveHoverAction(lanes, "left", 0, "hidden", 0).lanes;
  assert.deepEqual(slotsFromHoverLanes(one, { left: "archive", right: "todo", side: "left", more: "start" }), {
    left: "none",
    right: "todo",
    side: "left",
    more: "start",
  });
  assert.deepEqual(hoverLanesFromSlots({ left: "none", right: "none", side: "right", more: "end" }).left, []);
});

test("the right pill replaces the time only when the time is on the first line", () => {
  assert.equal(hoverClusterReplacesTime(ROW_LAYOUT_PRESETS.classic, "right"), true);
  assert.equal(hoverClusterReplacesTime(ROW_LAYOUT_PRESETS.classic, "left"), false);
  const timeHidden = normalizeThreadRowLayout({ top: ["sender:name"], middle: ["subject:truncate"], bottom: [], hidden: ["time"] });
  assert.equal(hoverClusterReplacesTime(timeHidden, "right"), false);
  const timeLower = normalizeThreadRowLayout({ top: ["sender:name"], middle: ["subject:truncate", "spacer", "time"], bottom: [], hidden: [] });
  assert.equal(hoverClusterReplacesTime(timeLower, "right"), false);
});

test("stored pref normalizes and re-derives its preset", () => {
  const fallback = { layout: DEFAULT_ROW_LAYOUT, preset: "classic" as const, setAt: 0 };
  assert.equal(normalizeThreadRowLayoutPref(null, fallback), fallback);
  const custom = normalizeThreadRowLayoutPref(
    { layout: { top: ["subject:wrap", "spacer", "time"] }, preset: "classic", setAt: 5 },
    fallback,
  );
  assert.equal(custom.preset, "custom");
  assert.equal(custom.setAt, 5);
  const preset = normalizeThreadRowLayoutPref({ layout: ROW_LAYOUT_PRESETS.compact, preset: "custom", setAt: 1 }, fallback);
  assert.equal(preset.preset, "compact");
});

test("every row the same height: height comes from the layout, not the thread", () => {
  assert.equal(layoutRowHeight(ROW_LAYOUT_PRESETS.classic, "default"), 52);
  assert.equal(layoutRowHeight(ROW_LAYOUT_PRESETS.compact, "compact"), 32);
  assert.ok(layoutRowHeight(ROW_LAYOUT_PRESETS.conversation, "default") > layoutRowHeight(ROW_LAYOUT_PRESETS.classic, "default"));
  const twoLine = setItemForm(DEFAULT_ROW_LAYOUT, "preview", "2");
  assert.ok(layoutRowHeight(twoLine, "default") > layoutRowHeight(DEFAULT_ROW_LAYOUT, "default"));
});
