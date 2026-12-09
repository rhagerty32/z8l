/**
 * Settings › Thread list. One global setting (every account, normal and wide rows) that decides what
 * each conversation row shows. Presets write every row key; changing any key switches to Custom.
 * Spec: z8l thread list handoff (Dec 8, 2026).
 */

export type ThreadListPreset = "classic" | "subjectFirst" | "compact" | "conversation";
export type ThreadListPresetId = ThreadListPreset | "custom";
export type ThreadListTopLine = "sender" | "subject";
/** Where the field that is NOT on the top line goes. */
export type ThreadListSecondary = "topLine" | "ownLine" | "withPreview" | "hidden";
export type ThreadListPreview = 0 | 1 | 2;
/** "Right edge" | "After sender". */
export type ThreadListTime = "end" | "inline";
export type ThreadListDensity = "compact" | "default" | "comfy";
export type ThreadListUnread = "bold" | "dot" | "both";

/** The keys a preset writes. */
export type ThreadListRow = {
  topLine: ThreadListTopLine;
  secondary: ThreadListSecondary;
  preview: ThreadListPreview;
  time: ThreadListTime;
  density: ThreadListDensity;
  unread: ThreadListUnread;
  avatars: boolean;
  attachmentCount: boolean;
  replyCount: boolean;
};

export type ThreadListSettings = ThreadListRow & {
  preset: ThreadListPresetId;
  /** The preset Custom started from. Rows that differ from it get a dot in Settings. */
  customBase: ThreadListPreset;
  /**
   * Light wash behind unread rows. Carried over from Appearance › "Unread background" so nobody loses
   * their choice. Presets leave it alone.
   */
  unreadFill: boolean;
};

export const THREAD_LIST_ROW_KEYS = [
  "topLine",
  "secondary",
  "preview",
  "time",
  "density",
  "unread",
  "avatars",
  "attachmentCount",
  "replyCount",
] as const satisfies readonly (keyof ThreadListRow)[];

export const THREAD_LIST_PRESETS: Record<ThreadListPreset, ThreadListRow> = {
  classic: {
    topLine: "sender",
    secondary: "withPreview",
    preview: 1,
    time: "end",
    density: "default",
    unread: "both",
    avatars: false,
    attachmentCount: true,
    replyCount: true,
  },
  subjectFirst: {
    topLine: "subject",
    secondary: "ownLine",
    preview: 1,
    time: "inline",
    density: "default",
    unread: "both",
    avatars: false,
    attachmentCount: true,
    replyCount: true,
  },
  compact: {
    topLine: "sender",
    secondary: "topLine",
    preview: 0,
    time: "end",
    density: "compact",
    unread: "both",
    avatars: false,
    attachmentCount: true,
    replyCount: false,
  },
  conversation: {
    topLine: "sender",
    secondary: "hidden",
    preview: 2,
    time: "end",
    density: "default",
    unread: "both",
    avatars: true,
    attachmentCount: true,
    replyCount: true,
  },
};

export const THREAD_LIST_PRESET_ORDER: ThreadListPresetId[] = ["classic", "subjectFirst", "compact", "conversation", "custom"];

export const THREAD_LIST_PRESET_COPY: Record<ThreadListPresetId, { title: string; detail: string }> = {
  classic: {
    title: "Classic",
    detail: "Sender on top, time on the right. Subject and a one-line preview below it, and the preview gives way first.",
  },
  subjectFirst: {
    title: "Subject first",
    detail: "The subject leads. Sender and time sit under it, then a one-line preview.",
  },
  compact: {
    title: "Compact",
    detail: "One line: sender, subject and time. No preview, so the most threads fit.",
  },
  conversation: {
    title: "Conversation",
    detail: "Sender on top, two lines of the latest message, avatars on. The subject is hidden, like a chat app.",
  },
  custom: {
    title: "Custom",
    detail: "Your own mix.",
  },
};

export const DEFAULT_THREAD_LIST: ThreadListSettings = {
  preset: "classic",
  customBase: "classic",
  // Off by default, as the Appearance switch was. Unread still reads from weight and the dot.
  unreadFill: false,
  ...THREAD_LIST_PRESETS.classic,
};

const PRESET_IDS = Object.keys(THREAD_LIST_PRESETS) as ThreadListPreset[];

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Anything stored (or nothing) to a valid setting. Unknown fields drop; bad values fall back to Classic. */
export function sanitizeThreadList(raw: unknown): ThreadListSettings {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_THREAD_LIST;
  return {
    preset: oneOf(value.preset, THREAD_LIST_PRESET_ORDER, d.preset),
    customBase: oneOf(value.customBase, PRESET_IDS, d.customBase),
    unreadFill: bool(value.unreadFill, d.unreadFill),
    topLine: oneOf(value.topLine, ["sender", "subject"] as const, d.topLine),
    secondary: oneOf(value.secondary, ["topLine", "ownLine", "withPreview", "hidden"] as const, d.secondary),
    preview: oneOf(value.preview, [0, 1, 2] as const, d.preview),
    time: oneOf(value.time, ["end", "inline"] as const, d.time),
    density: oneOf(value.density, ["compact", "default", "comfy"] as const, d.density),
    unread: oneOf(value.unread, ["bold", "dot", "both"] as const, d.unread),
    avatars: bool(value.avatars, d.avatars),
    attachmentCount: bool(value.attachmentCount, d.attachmentCount),
    replyCount: bool(value.replyCount, d.replyCount),
  };
}

/** Picking a preset overwrites every row key. Custom keeps whatever is set now. */
export function applyThreadListPreset(current: ThreadListSettings, preset: ThreadListPresetId): ThreadListSettings {
  if (preset === "custom") {
    if (current.preset === "custom") return current;
    return { ...current, preset: "custom", customBase: current.preset };
  }
  return { ...current, ...THREAD_LIST_PRESETS[preset], preset, customBase: preset };
}

/**
 * Change row keys. Any real change switches to Custom and remembers which preset it started from.
 * `unreadFill` is not a preset key, so changing only it keeps the preset.
 */
export function patchThreadList(current: ThreadListSettings, patch: Partial<ThreadListSettings>): ThreadListSettings {
  const { preset: _p, customBase: _b, ...rest } = patch;
  const next = { ...current, ...rest };
  const rowChanged = THREAD_LIST_ROW_KEYS.some((key) => next[key] !== current[key]);
  if (!rowChanged) return next;
  if (current.preset === "custom") return next;
  return { ...next, preset: "custom", customBase: current.preset };
}

/** Pane header "Reset to default": back to Classic. */
export function resetThreadList(current: ThreadListSettings): ThreadListSettings {
  return applyThreadListPreset(current, "classic");
}

/** Row keys that differ from the preset Custom started from. Empty unless the preset is Custom. */
export function changedFromBase(settings: ThreadListSettings): Set<keyof ThreadListRow> {
  const out = new Set<keyof ThreadListRow>();
  if (settings.preset !== "custom") return out;
  const base = THREAD_LIST_PRESETS[settings.customBase];
  for (const key of THREAD_LIST_ROW_KEYS) if (settings[key] !== base[key]) out.add(key);
  return out;
}

/** The row values exactly match a preset (used to describe Custom). */
export function matchingPreset(settings: ThreadListRow): ThreadListPreset | null {
  for (const id of PRESET_IDS) {
    const preset = THREAD_LIST_PRESETS[id];
    if (THREAD_LIST_ROW_KEYS.every((key) => preset[key] === settings[key])) return id;
  }
  return null;
}

/** The old Appearance › Thread list switches (localStorage `z8l.unreadShowDot` and friends). */
export type LegacyUnreadPrefs = {
  unreadShowDot?: boolean | null;
  unreadShowBackground?: boolean | null;
  unreadBold?: boolean | null;
};

/**
 * Carry the Appearance switches over the first time this setting loads.
 * Dot + bold → Both, one of them → that one. Both off has no exact match: it maps to Dot, the
 * quietest choice. The background switch becomes `unreadFill`. Nothing stored → Classic defaults.
 */
export function migrateThreadList(legacy: LegacyUnreadPrefs): ThreadListSettings {
  const dot = legacy.unreadShowDot ?? true;
  const bold = legacy.unreadBold ?? true;
  const unread: ThreadListUnread = dot && bold ? "both" : bold ? "bold" : "dot";
  const next = { ...DEFAULT_THREAD_LIST, unreadFill: legacy.unreadShowBackground ?? DEFAULT_THREAD_LIST.unreadFill };
  return unread === "both" ? next : patchThreadList(next, { unread });
}

// ---------- Geometry ----------

export type ThreadListShape = {
  /** One text line, e.g. Compact or a wide Classic row. */
  oneLine: boolean;
  /** Visual blocks stacked in the row (a two-line preview is one block). */
  blocks: number;
  /** Text lines in total. */
  lines: number;
};

type Triple = readonly [number, number, number];
const DENSITY_INDEX: Record<ThreadListDensity, 0 | 1 | 2> = { compact: 0, default: 1, comfy: 2 };

export const TL_TYPE = {
  top: [
    [12, 16],
    [13, 18],
    [14, 20],
  ],
  headline: [
    [13, 16],
    [14, 18],
    [15, 20],
  ],
  line: [
    [12, 16],
    [12, 16],
    [13, 18],
  ],
  meta: [
    [11, 12],
    [11, 12],
    [12, 14],
  ],
} as const;

export const TL_AVATAR: Triple = [20, 22, 28];
export const TL_AVATAR_GAP: Triple = [8, 10, 12];

/** Sender cap on one-line normal rows; the subject never disappears. */
export const TL_SENDER_CAP = 140;
/** Sender column on wide rows, and the 16 px after it. */
export const TL_WIDE_SENDER = 176;
export const TL_WIDE_TIME = 64;
/** A preview narrower than this hides instead of showing a lone "…". */
export const TL_PREVIEW_MIN = 24;

/** Wide rows, from the density table: c / d / f. */
const WIDE_HEIGHT = {
  oneLine: [32, 40, 48],
  oneLineNoPreview: [28, 32, 40],
  twoLinePreview: [44, 52, 60],
  subjectFirst: [48, 56, 64],
} as const satisfies Record<string, Triple>;

/** Lines shown in a normal (narrow) row. */
export function rowShape(row: Pick<ThreadListRow, "topLine" | "secondary" | "preview">): ThreadListShape {
  let blocks = 1;
  let lines = 1;
  if (row.secondary === "ownLine") {
    blocks += 1;
    lines += 1;
  }
  const previewOnTop = row.secondary === "topLine" && row.preview === 1;
  if (row.preview > 0 && !previewOnTop) {
    blocks += 1;
    lines += row.preview;
  } else if (row.secondary === "withPreview") {
    // Preview off: the other field still gets its own line.
    blocks += 1;
    lines += 1;
  }
  return { oneLine: lines === 1, blocks, lines };
}

/** Top and bottom padding for a normal row. Matches the measured table. */
function rowPad(shape: ThreadListShape, density: ThreadListDensity): number {
  const i = DENSITY_INDEX[density];
  if (shape.lines === 1) return ([8, 9, 10] as const)[i];
  if (shape.lines === 2) return ([5, 8, 12] as const)[i];
  if (shape.blocks === 2) return ([5, 8, 11] as const)[i];
  return ([6, 9, 12] as const)[i];
}

/** Row height in px (1 px row line inside), normal or wide. */
export function threadRowHeight(row: ThreadListRow, wide = false): number {
  const i = DENSITY_INDEX[row.density];
  if (wide) {
    if (row.topLine === "subject") return WIDE_HEIGHT.subjectFirst[i];
    if (row.preview === 2) return WIDE_HEIGHT.twoLinePreview[i];
    if (row.preview === 0) return WIDE_HEIGHT.oneLineNoPreview[i];
    return WIDE_HEIGHT.oneLine[i];
  }
  const shape = rowShape(row);
  const top = row.topLine === "subject" ? TL_TYPE.headline[i][1] : TL_TYPE.top[i][1];
  const line = TL_TYPE.line[i][1];
  const text = top + (shape.lines - 1) * line;
  const gaps = (shape.blocks - 1) * 2;
  return rowPad(shape, row.density) * 2 + text + gaps;
}

/** "N threads on screen" under the list header (45 px). */
export function threadsOnScreen(listHeight: number, rowHeight: number): number {
  if (!(rowHeight > 0)) return 0;
  return Math.max(0, Math.floor((listHeight - 45) / rowHeight));
}

// ---------- Truncation ----------

export type TruncationInput = {
  /** Width of the shared line. */
  line: number;
  /** Time, counts, avatar, dot and the gaps around them. Never shrink. */
  fixed: number;
  /** Natural widths. Use 0 for a field that is not on this line. */
  sender: number;
  subject: number;
  preview: number;
  /** Cap for the sender (140 on one-line rows, 176 column on wide rows). Infinity when it has its own line. */
  senderCap?: number;
  /** Gap between items on the line (6) and subject → preview (8). */
  gap?: number;
  previewGap?: number;
};

export type TruncationResult = { sender: number; subject: number; preview: number };

/**
 * Widths each field gets on one shared line. The preview gives way first (and hides under 24 px),
 * then the subject, then the sender. Fixed items never shrink.
 */
export function truncateLine(input: TruncationInput): TruncationResult {
  const gap = input.gap ?? 6;
  const previewGap = input.previewGap ?? 8;
  const cap = input.senderCap ?? Number.POSITIVE_INFINITY;
  let room = Math.max(0, input.line - input.fixed);
  // Sender: natural width, capped. It truncates last, but only against the room left.
  const senderWanted = input.sender > 0 ? Math.min(input.sender, cap) : 0;
  const sender = Math.min(senderWanted, room);
  room -= sender;
  if (sender > 0 && (input.subject > 0 || input.preview > 0)) room = Math.max(0, room - gap);
  const subject = Math.min(input.subject, room);
  room -= subject;
  let preview = 0;
  if (input.preview > 0) {
    const left = room - (subject > 0 ? previewGap : 0);
    preview = left >= TL_PREVIEW_MIN ? Math.min(input.preview, left) : 0;
  }
  return { sender, subject, preview };
}

export type ThreadRowGeometry = {
  height: number;
  /** Equal top and bottom padding. */
  pad: number;
  /** Line height of the first line (centers the unread dot on it). */
  firstLine: number;
  /** How the two hover buttons fit: 22 px stack, 20 px stack, or side by side on short rows. */
  quick: "stack" | "stack-sm" | "row";
};

export function threadRowGeometry(row: ThreadListRow, wide = false): ThreadRowGeometry {
  const i = DENSITY_INDEX[row.density];
  const height = threadRowHeight(row, wide);
  const top = TL_TYPE.top[i][1];
  const head = TL_TYPE.headline[i][1];
  const line = TL_TYPE.line[i][1];
  let content: number;
  let firstLine: number;
  if (wide && row.topLine === "sender") {
    firstLine = top;
    content = row.preview === 2 ? Math.max(top, line * 2) : top;
  } else if (wide) {
    firstLine = head;
    content = head + 2 + line;
  } else {
    firstLine = row.topLine === "subject" ? head : top;
    content = height - rowPad(rowShape(row), row.density) * 2;
  }
  const pad = Math.max(0, Math.floor((height - content) / 2));
  const quick = height >= 50 ? "stack" : height >= 46 ? "stack-sm" : "row";
  return { height, pad, firstLine, quick };
}

// ---------- Option labels (Settings and the command palette) ----------

export const THREAD_LIST_UNREAD: { id: ThreadListUnread; title: string; detail: string }[] = [
  { id: "bold", title: "Bold", detail: "SemiBold sender and subject, no dot" },
  { id: "dot", title: "Dot", detail: "A dot, normal weight" },
  { id: "both", title: "Both", detail: "Dot and SemiBold text" },
];
