/**
 * Thread-row layout: what each conversation row shows, and where. T3-style lanes —
 * top / middle / bottom / hidden, items left to right, `id:form` entries, spacers
 * repeatable. Every row is the same height: lanes in the layout are always rendered
 * and reserved, so a thread with no labels or preview still takes the full row.
 * There is deliberately no fit-vs-same-height choice.
 */
import {
  TL_AVATAR,
  TL_TYPE,
  type ThreadListDensity,
  type ThreadListPreset,
  type ThreadListPresetId,
  type ThreadListSettings,
} from "./threadListSettings.ts";
import { DEFAULT_ROW_QUICK, ROW_QUICK_ACTIONS, type RowQuickAction, type RowQuickSide, type RowQuickSlots } from "./rowQuickActions.ts";

export type RowItemId =
  | "avatar"
  | "sender"
  | "subject"
  | "preview"
  | "time"
  | "labels"
  | "unreadDot"
  | "attachmentCount"
  | "replyCount"
  | "pinned"
  | "sentLast"
  | "muted"
  | "todoRing"
  | "spacer";

export type RowLane = "top" | "middle" | "bottom" | "hidden";
export const ROW_LANES: RowLane[] = ["top", "middle", "bottom", "hidden"];
export const ROW_VISIBLE_LANES: RowLane[] = ["top", "middle", "bottom"];

/** Lane entries are `id` or `id:form`. Spacer may repeat; everything else appears once. */
export type ThreadRowLayout = Record<RowLane, string[]>;

export const ROW_ITEMS: { id: RowItemId; title: string }[] = [
  { id: "avatar", title: "Avatar" },
  { id: "sender", title: "Sender" },
  { id: "subject", title: "Subject" },
  { id: "preview", title: "Preview" },
  { id: "time", title: "Time" },
  { id: "labels", title: "Labels" },
  { id: "unreadDot", title: "Unread dot" },
  { id: "attachmentCount", title: "Attachments" },
  { id: "replyCount", title: "Replies" },
  { id: "pinned", title: "Pinned" },
  { id: "sentLast", title: "You sent last" },
  { id: "muted", title: "Muted" },
  { id: "todoRing", title: "To do ring" },
  { id: "spacer", title: "Spacer" },
];

export const ROW_ITEM_TITLE: Record<RowItemId, string> = Object.fromEntries(
  ROW_ITEMS.map((item) => [item.id, item.title]),
) as Record<RowItemId, string>;

/** Per-item forms. First entry is the default; a bad stored form falls back to it. */
export const ROW_ITEM_FORMS: Partial<Record<RowItemId, { form: string; title: string }[]>> = {
  sender: [
    { form: "name", title: "Name" },
    { form: "name+email", title: "Name + email" },
  ],
  subject: [
    { form: "truncate", title: "One line" },
    { form: "wrap", title: "Wrap" },
  ],
  preview: [
    { form: "1", title: "1 line" },
    { form: "2", title: "2 lines" },
  ],
  labels: [
    { form: "chips", title: "Chips" },
    { form: "count", title: "Count" },
  ],
};

const ITEM_IDS = new Set<string>(ROW_ITEMS.map((item) => item.id));

export function entryId(entry: string): RowItemId | null {
  const id = entry.split(":")[0];
  return ITEM_IDS.has(id) ? (id as RowItemId) : null;
}

export function entryForm(entry: string): string | null {
  const id = entryId(entry);
  if (!id) return null;
  const forms = ROW_ITEM_FORMS[id];
  if (!forms) return null;
  const raw = entry.slice(id.length + 1);
  return forms.some((f) => f.form === raw) ? raw : forms[0].form;
}

/** Canonical entry: form items always carry their form, so layouts compare cleanly. */
export function makeEntry(id: RowItemId, form?: string): string {
  const forms = ROW_ITEM_FORMS[id];
  if (!forms) return id;
  const picked = forms.some((f) => f.form === form) ? form : forms[0].form;
  return `${id}:${picked}`;
}

function canonical(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  const id = entryId(entry);
  if (!id) return null;
  return makeEntry(id, entryForm(entry) ?? undefined);
}

export const ROW_LAYOUT_PRESETS: Record<ThreadListPreset, ThreadRowLayout> = {
  classic: {
    top: ["unreadDot", "sender:name", "spacer", "time"],
    middle: ["subject:truncate", "preview:1", "labels:chips", "todoRing", "attachmentCount", "replyCount", "sentLast"],
    bottom: [],
    hidden: ["avatar", "pinned", "muted"],
  },
  subjectFirst: {
    top: ["unreadDot", "subject:truncate"],
    middle: ["sender:name", "time", "spacer", "labels:chips", "todoRing", "attachmentCount", "replyCount", "sentLast"],
    bottom: ["preview:1"],
    hidden: ["avatar", "pinned", "muted"],
  },
  compact: {
    top: ["unreadDot", "sender:name", "subject:truncate", "spacer", "labels:chips", "todoRing", "attachmentCount", "sentLast", "time"],
    middle: [],
    bottom: [],
    hidden: ["avatar", "preview:1", "replyCount", "pinned", "muted"],
  },
  conversation: {
    top: ["unreadDot", "avatar", "sender:name", "spacer", "labels:chips", "todoRing", "attachmentCount", "replyCount", "sentLast", "time"],
    middle: ["preview:2"],
    bottom: [],
    hidden: ["subject:truncate", "pinned", "muted"],
  },
};

export const DEFAULT_ROW_LAYOUT: ThreadRowLayout = ROW_LAYOUT_PRESETS.classic;

export function cloneLayout(layout: ThreadRowLayout): ThreadRowLayout {
  return { top: [...layout.top], middle: [...layout.middle], bottom: [...layout.bottom], hidden: [...layout.hidden] };
}

export function layoutEquals(a: ThreadRowLayout, b: ThreadRowLayout): boolean {
  return ROW_LANES.every((lane) => a[lane].length === b[lane].length && a[lane].every((entry, i) => entry === b[lane][i]));
}

export function matchingLayoutPreset(layout: ThreadRowLayout): ThreadListPreset | null {
  for (const id of Object.keys(ROW_LAYOUT_PRESETS) as ThreadListPreset[]) {
    if (layoutEquals(layout, ROW_LAYOUT_PRESETS[id])) return id;
  }
  return null;
}

export function itemLane(layout: ThreadRowLayout, id: RowItemId): RowLane | null {
  for (const lane of ROW_LANES) if (layout[lane].some((entry) => entryId(entry) === id)) return lane;
  return null;
}

export function itemVisible(layout: ThreadRowLayout, id: RowItemId): boolean {
  const lane = itemLane(layout, id);
  return lane !== null && lane !== "hidden";
}

export function itemForm(layout: ThreadRowLayout, id: RowItemId): string | null {
  for (const lane of ROW_LANES) {
    const entry = layout[lane].find((e) => entryId(e) === id);
    if (entry) return entryForm(entry);
  }
  return null;
}

/**
 * Anything stored to a valid layout. Unknown ids and dupes drop, bad forms take the
 * default, spacers never sit in Hidden, missing items land in Hidden. Identity rule:
 * sender and subject cannot both hide — the subject comes back to the middle lane.
 */
/** At most two spacers per lane: one alignment split, one flexible gap. */
export const MAX_SPACERS_PER_LANE = 2;

/**
 * Spacers only mean something between/around real items: a spacer-only lane
 * reserves a blank line, consecutive spacers just add gaps, and a third
 * spacer in a lane has no alignment job left. Tidy all three away wherever
 * a layout is stored or moved, so geometry and the editor agree.
 */
export function tidySpacers(layout: ThreadRowLayout): ThreadRowLayout {
  const out = cloneLayout(layout);
  for (const lane of ROW_VISIBLE_LANES) {
    const entries = out[lane];
    if (!entries.some((entry) => entryId(entry) !== "spacer")) {
      out[lane] = [];
      continue;
    }
    const kept: string[] = [];
    let spacers = 0;
    for (const entry of entries) {
      if (entryId(entry) === "spacer") {
        if (spacers >= MAX_SPACERS_PER_LANE) continue;
        if (kept.length > 0 && entryId(kept[kept.length - 1]) === "spacer") continue;
        spacers += 1;
      }
      kept.push(entry);
    }
    out[lane] = kept;
  }
  out.hidden = out.hidden.filter((entry) => entryId(entry) !== "spacer");
  return out;
}

export function normalizeThreadRowLayout(raw: unknown): ThreadRowLayout {
  if (!raw || typeof raw !== "object") return cloneLayout(DEFAULT_ROW_LAYOUT);
  const value = raw as Record<string, unknown>;
  const out: ThreadRowLayout = { top: [], middle: [], bottom: [], hidden: [] };
  const seen = new Set<RowItemId>();
  for (const lane of ROW_LANES) {
    const entries = Array.isArray(value[lane]) ? (value[lane] as unknown[]) : [];
    for (const rawEntry of entries) {
      const entry = canonical(rawEntry);
      if (!entry) continue;
      const id = entryId(entry) as RowItemId;
      if (id === "spacer") {
        if (lane !== "hidden") out[lane].push("spacer");
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      out[lane].push(entry);
    }
  }
  for (const item of ROW_ITEMS) {
    if (item.id === "spacer" || seen.has(item.id)) continue;
    if (item.id === "sentLast") continue;
    out.hidden.push(makeEntry(item.id));
  }
  if (!seen.has("sentLast")) {
    const countsLane = ROW_VISIBLE_LANES.find((lane) =>
      out[lane].some((entry) => ["replyCount", "attachmentCount", "todoRing"].includes(entryId(entry) ?? "")),
    );
    if (countsLane) {
      out[countsLane].push("sentLast");
    } else {
      const anchorLane = ROW_VISIBLE_LANES.find((lane) =>
        out[lane].some((entry) => entryId(entry) === "sender" || entryId(entry) === "subject"),
      );
      if (anchorLane) {
        const at = out[anchorLane].findIndex((entry) => entryId(entry) === "sender" || entryId(entry) === "subject");
        out[anchorLane].splice(at + 1, 0, "sentLast");
      } else {
        out.middle.push("sentLast");
      }
    }
  }
  if (!itemVisible(out, "sender") && !itemVisible(out, "subject")) {
    out.hidden = out.hidden.filter((entry) => entryId(entry) !== "subject");
    out.middle.push(makeEntry("subject", itemForm(out, "subject") ?? undefined));
  }
  return tidySpacers(out);
}

/**
 * One-time migration: derive a layout from the old preset keys, so the row a user
 * already has is the row they keep. After that the layout pref is the source.
 */
export function layoutFromThreadList(tl: ThreadListSettings): ThreadRowLayout {
  const top: string[] = [];
  const middle: string[] = [];
  const bottom: string[] = [];
  const hidden: string[] = [];
  const senderTop = tl.topLine === "sender";
  const other: RowItemId = senderTop ? "subject" : "sender";
  const entryFor = (id: RowItemId) => makeEntry(id, id === "preview" ? String(Math.max(1, tl.preview)) : undefined);

  if (tl.unread !== "bold") top.push("unreadDot");
  else hidden.push("unreadDot");
  if (tl.avatars) top.push("avatar");
  else hidden.push("avatar");

  top.push(entryFor(tl.topLine));
  const previewOnTop = tl.secondary === "topLine" && tl.preview === 1;
  if (tl.secondary === "topLine") top.push(entryFor(other));
  if (previewOnTop) top.push(entryFor("preview"));
  if (tl.secondary === "ownLine") middle.push(entryFor(other));
  if (tl.secondary === "withPreview") middle.push(entryFor(other));
  if (tl.secondary === "hidden") hidden.push(entryFor(other));
  if (tl.preview > 0 && !previewOnTop) {
    if (tl.secondary === "ownLine") bottom.push(entryFor("preview"));
    else middle.push(entryFor("preview"));
  }
  if (tl.preview === 0) hidden.push(makeEntry("preview", "1"));

  // Labels and the to-do ring always showed; they ride with the counts. Counts sat
  // at the right edge, so a spacer pushes them there unless a preview already fills.
  const countsLane = tl.preview === 2 || middle.length === 0 ? top : middle;
  if (!countsLane.some((entry) => entryId(entry) === "preview")) countsLane.push("spacer");
  countsLane.push("labels:chips", "todoRing");
  if (tl.attachmentCount) countsLane.push("attachmentCount");
  else hidden.push("attachmentCount");
  if (tl.replyCount) countsLane.push("replyCount");
  else hidden.push("replyCount");
  countsLane.push("sentLast");
  hidden.push("pinned", "muted");

  // Time: after the sender when inline, otherwise pushed to the right edge.
  const senderLane = senderTop || tl.secondary === "topLine" ? top : tl.secondary === "hidden" ? null : middle;
  if (tl.time === "inline" && senderLane) {
    const at = senderLane.findIndex((entry) => entryId(entry) === "sender");
    senderLane.splice(at + 1, 0, "time");
  } else {
    if (!top.includes("spacer")) top.push("spacer");
    top.push("time");
  }
  return normalizeThreadRowLayout({ top, middle, bottom, hidden });
}

export type MoveResult = { layout: ThreadRowLayout; ok: boolean; reason?: string };

/**
 * Move one entry (by lane + index, so spacers work) to a lane + index in the layout
 * after removal. A move that would hide both sender and subject is refused, not
 * silently repaired, so the editor can say why.
 */
export function moveRowItem(
  layout: ThreadRowLayout,
  fromLane: RowLane,
  fromIndex: number,
  toLane: RowLane,
  toIndex: number,
): MoveResult {
  const entry = layout[fromLane][fromIndex];
  if (!entry) return { layout, ok: false, reason: "Nothing to move." };
  const id = entryId(entry);
  if (id === "spacer" && toLane === "hidden") return { layout, ok: false, reason: "Spacers can't be hidden. Remove it instead." };
  if (id === "spacer" && toLane !== fromLane && !layout[toLane].some((entry) => entryId(entry) !== "spacer")) {
    return { layout, ok: false, reason: "A spacer needs items on its line — put something there first." };
  }
  if (toLane === "hidden" && (id === "sender" || id === "subject")) {
    const otherId: RowItemId = id === "sender" ? "subject" : "sender";
    if (!itemVisible(layout, otherId)) {
      return { layout, ok: false, reason: "Sender and subject can't both be hidden — a row needs one of them." };
    }
  }
  const next = cloneLayout(layout);
  next[fromLane].splice(fromIndex, 1);
  const at = Math.max(0, Math.min(toIndex, next[toLane].length));
  next[toLane].splice(at, 0, entry);
  // Moving the last real item out of a lane leaves its spacers jobless.
  return { layout: tidySpacers(next), ok: true };
}

export function addSpacer(layout: ThreadRowLayout, lane: RowLane = "top"): ThreadRowLayout {
  if (lane === "hidden") return layout;
  if (!layout[lane].some((entry) => entryId(entry) !== "spacer")) return layout;
  if (layout[lane].filter((entry) => entryId(entry) === "spacer").length >= MAX_SPACERS_PER_LANE) return layout;
  const next = cloneLayout(layout);
  next[lane].push("spacer");
  return tidySpacers(next);
}

export function removeSpacer(layout: ThreadRowLayout, lane: RowLane, index: number): ThreadRowLayout {
  if (layout[lane][index] !== "spacer") return layout;
  const next = cloneLayout(layout);
  next[lane].splice(index, 1);
  return next;
}

export function setItemForm(layout: ThreadRowLayout, id: RowItemId, form: string): ThreadRowLayout {
  const next = cloneLayout(layout);
  for (const lane of ROW_LANES) {
    const at = next[lane].findIndex((entry) => entryId(entry) === id);
    if (at >= 0) next[lane][at] = makeEntry(id, form);
  }
  return next;
}

/** The stored pref: layout + which preset it is (or Custom) + when it was set. */
export type ThreadRowLayoutPref = {
  layout: ThreadRowLayout;
  preset: ThreadListPresetId;
  setAt: number;
};

export function normalizeThreadRowLayoutPref(raw: unknown, fallback: ThreadRowLayoutPref): ThreadRowLayoutPref {
  if (!raw || typeof raw !== "object") return fallback;
  const value = raw as Record<string, unknown>;
  if (!value.layout || typeof value.layout !== "object") return fallback;
  const layout = normalizeThreadRowLayout(value.layout);
  const matched = matchingLayoutPreset(layout);
  const stored = value.preset;
  const preset: ThreadListPresetId =
    matched ?? (stored === "classic" || stored === "subjectFirst" || stored === "compact" || stored === "conversation" || stored === "custom" ? "custom" : "custom");
  const setAt = typeof value.setAt === "number" && Number.isFinite(value.setAt) ? value.setAt : 0;
  return { layout, preset, setAt };
}

/**
 * Keep the old threadList keys roughly truthful for sync (display.avatars and
 * friends) and anything else still reading them. The layout is the source now.
 */
export function legacyKeysFromLayout(layout: ThreadRowLayout): Partial<ThreadListSettings> {
  const senderLane = itemLane(layout, "sender");
  const subjectLane = itemLane(layout, "subject");
  const topFirst = layout.top.map(entryId).find((id) => id === "sender" || id === "subject");
  const topLine = topFirst ?? (itemVisible(layout, "subject") && !itemVisible(layout, "sender") ? "subject" : "sender");
  const otherLane = topLine === "sender" ? subjectLane : senderLane;
  const previewLane = itemLane(layout, "preview");
  const secondary =
    otherLane === "hidden" || otherLane === null
      ? "hidden"
      : otherLane === "top"
        ? "topLine"
        : previewLane === otherLane
          ? "withPreview"
          : "ownLine";
  const preview = !itemVisible(layout, "preview") ? 0 : itemForm(layout, "preview") === "2" ? 2 : 1;
  const senderIndex = senderLane && senderLane !== "hidden" ? layout[senderLane].findIndex((e) => entryId(e) === "sender") : -1;
  const timeAfterSender =
    senderLane !== null &&
    senderLane !== "hidden" &&
    senderIndex >= 0 &&
    entryId(layout[senderLane][senderIndex + 1] ?? "") === "time";
  return {
    topLine,
    secondary,
    preview: preview as 0 | 1 | 2,
    time: timeAfterSender ? "inline" : "end",
    avatars: itemVisible(layout, "avatar"),
    attachmentCount: itemVisible(layout, "attachmentCount"),
    replyCount: itemVisible(layout, "replyCount"),
  };
}

// ---------- Hover actions as left / right slots ----------

/** Hover actions in picker order, without the empty slot. */
export const HOVER_ACTION_IDS: RowQuickAction[] = ROW_QUICK_ACTIONS.map((a) => a.id).filter((id) => id !== "none");

export type HoverLane = "left" | "right" | "hidden";
export type HoverLanes = Record<HoverLane, RowQuickAction[]>;

export function hoverLanesFromSlots(slots: RowQuickSlots): HoverLanes {
  const left = slots.left === "none" ? [] : [slots.left];
  const right = slots.right === "none" || slots.right === slots.left ? [] : [slots.right];
  const shown: RowQuickAction[] = [...left, ...right];
  return { left, right, hidden: HOVER_ACTION_IDS.filter((id) => !shown.includes(id)) };
}

/**
 * Lanes back to the stored pref. Each visible lane holds at most one action;
 * side and ••• position carry over from the current pref unless overridden.
 */
export function slotsFromHoverLanes(lanes: HoverLanes, base: RowQuickSlots = DEFAULT_ROW_QUICK): RowQuickSlots {
  const left = lanes.left.find((id) => id !== "none") ?? "none";
  const right = lanes.right.find((id) => id !== "none" && id !== left) ?? "none";
  return { ...base, left, right };
}

/** Ordered active actions (left, then right) back to slots — the keyboard-restore path. */
export function slotsFromHover(active: RowQuickAction[], base: RowQuickSlots = DEFAULT_ROW_QUICK): RowQuickSlots {
  const clean = [...new Set(active.filter((id) => id !== "none"))].slice(0, 2);
  return { ...base, left: clean[0] ?? "none", right: clean[1] ?? "none" };
}

/**
 * Move one hover action between Left, Right and Hidden. Dropping onto an
 * occupied visible slot swaps: left↔right exchange places, and a hidden
 * action dropped on Left/Right replaces the occupant, which returns to
 * Hidden. That keeps the editor to one gesture — no "hide one first" dead end.
 */
export function moveHoverAction(
  lanes: HoverLanes,
  from: HoverLane,
  fromIndex: number,
  to: HoverLane,
  _toIndex: number,
): { lanes: HoverLanes; ok: boolean; reason?: string } {
  const id = lanes[from][fromIndex];
  if (!id) return { lanes, ok: false, reason: "Nothing to move." };
  if (from === to) return { lanes, ok: true };
  const next: HoverLanes = { left: [...lanes.left], right: [...lanes.right], hidden: [...lanes.hidden] };
  next[from].splice(fromIndex, 1);
  if (to === "hidden") {
    next.hidden.push(id);
  } else {
    const occupant = next[to][0];
    next[to] = [id];
    if (occupant) {
      if (from === "hidden") next.hidden.push(occupant);
      else next[from] = [occupant];
    }
  }
  // Hidden stays in picker order so the board never reshuffles under the pointer.
  next.hidden = HOVER_ACTION_IDS.filter((action) => next.hidden.includes(action));
  return { lanes: next, ok: true };
}

/**
 * Whether the right-side hover pill takes the time's place. Only when the
 * time is on the first visible line — a time the layout moved to a lower
 * line (or hid) is left alone, and a left-side pill never touches it.
 */
export function hoverClusterReplacesTime(layout: ThreadRowLayout, side: RowQuickSide): boolean {
  if (side !== "right") return false;
  const firstLane = ROW_VISIBLE_LANES.find((lane) => layout[lane].length > 0);
  if (!firstLane) return false;
  const entries = layout[firstLane];
  const at = entries.findIndex((entry) => entryId(entry) === "time");
  if (at < 0) return false;
  // Only a time pushed to the right edge sits under the pill. A time placed
  // inline after the sender (no spacer/preview before it) is nowhere near
  // the pill and must not fade.
  return entries.slice(0, at).some((entry) => entryId(entry) === "spacer" || entryId(entry) === "preview");
}

// ---------- Geometry: one height for every thread ----------

const DENSITY_INDEX: Record<ThreadListDensity, 0 | 1 | 2> = { compact: 0, default: 1, comfy: 2 };

/** Reserved height of one lane. Empty lanes take nothing; a lane with items always takes its line. */
export function laneHeight(layout: ThreadRowLayout, lane: RowLane, density: ThreadListDensity): number {
  const entries = layout[lane];
  if (lane === "hidden" || entries.length === 0) return 0;
  const i = DENSITY_INDEX[density];
  let height: number = lane === "top" ? TL_TYPE.top[i][1] : TL_TYPE.line[i][1];
  for (const entry of entries) {
    const id = entryId(entry);
    if (id === "preview" && entryForm(entry) === "2") height = Math.max(height, TL_TYPE.line[i][1] * 2);
    if (id === "subject" && entryForm(entry) === "wrap") height = Math.max(height, (lane === "top" ? TL_TYPE.headline[i][1] : TL_TYPE.line[i][1]) * 2);
    if (id === "avatar") height = Math.max(height, TL_AVATAR[i]);
  }
  return height;
}

export type LayoutRowGeometry = {
  height: number;
  pad: number;
  firstLine: number;
  /** Hover pill placement: centered on the first text line, clamped inside the row. */
  hoverTop: number;
  hoverHeight: number;
  quick: "stack" | "stack-sm" | "row";
};

export function layoutRowGeometry(layout: ThreadRowLayout, density: ThreadListDensity, wide = false): LayoutRowGeometry {
  const i = DENSITY_INDEX[density];
  const heights = ROW_VISIBLE_LANES.map((lane) => laneHeight(layout, lane, density)).filter((h) => h > 0);
  const lines = Math.max(1, Math.round(heights.reduce((sum, h) => sum + h, 0) / TL_TYPE.line[i][1]));
  const gaps = Math.max(0, heights.length - 1) * 2;
  let pad: number = lines === 1 ? ([8, 9, 10] as const)[i] : lines === 2 ? ([5, 8, 12] as const)[i] : ([6, 9, 12] as const)[i];
  if (wide) pad = Math.max(4, pad - 4);
  const height = pad * 2 + heights.reduce((sum, h) => sum + h, 0) + gaps;
  const firstLine = heights[0] ?? TL_TYPE.top[i][1];
  // The pill centers on the first *text* line, not a tall first lane
  // (preview:2 / subject:wrap / avatar), and never spills past the row:
  // short and wide rows shrink it instead of clipping it.
  const firstLane = ROW_VISIBLE_LANES.find((lane) => layout[lane].length > 0);
  const firstText =
    firstLane === "top"
      ? layout.top.some((entry) => entryId(entry) === "subject" && entryForm(entry) === "wrap")
        ? TL_TYPE.headline[i][1]
        : TL_TYPE.top[i][1]
      : TL_TYPE.line[i][1];
  const hoverHeight = Math.max(20, Math.min(28, height - 4));
  const hoverTop = Math.max(2, Math.min(pad + (firstText - hoverHeight) / 2, height - hoverHeight - 2));
  const quick = height >= 50 ? "stack" : height >= 46 ? "stack-sm" : "row";
  return { height, pad, firstLine, hoverTop, hoverHeight, quick };
}

export function layoutRowHeight(layout: ThreadRowLayout, density: ThreadListDensity, wide = false): number {
  return layoutRowGeometry(layout, density, wide).height;
}
