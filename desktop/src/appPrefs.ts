import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import {
  claimLegacyStorage,
  localStateAccount,
  scopedStorageKey,
  subscribeLocalStateAccount,
} from "./localStateAccount.ts";
import { track } from "./analytics";
import { isValidEmail, normalizeEmail } from "./teamAlignment";
import {
  THREAD_DENSITIES,
  THREAD_QUOTE_STYLES,
  THREAD_RUN_STYLES,
  THREAD_WIDTHS,
  type ThreadDensity,
  type ThreadQuoteStyle,
  type ThreadRunStyle,
  type ThreadWidth,
} from "./threadDisplay";
import { PANEL_LAYOUT, PANEL_CSS_VARS, readPanelWidth } from "./panelLayout";
import { applyColorTheme } from "./colorTheme";
import { applyStoredLayoutVars, readSplitRatio } from "./threadSplit";
import { COPY_SHORTCUT_TARGETS, type CopyShortcutTarget } from "./copyLinks";
import { hiddenCategoryLabelIds, parkedInboxTabs } from "./hiddenNotice";
import { sanitizeCollapsedLabelIds } from "./labelNest";
import { sanitizeSidebarIdOrder, sanitizeSidebarItems, sanitizeSidebarMailboxOrder, sanitizeSidebarSectionOrder } from "./sidebarOrder";
import type { InboxSortMode } from "./types";
import {
  DEFAULT_THREAD_LIST,
  THREAD_LIST_PRESETS,
  migrateThreadList,
  sanitizeThreadList,
  type ThreadListPresetId,
  type ThreadListSettings,
} from "./threadListSettings";
import {
  DEFAULT_ROW_LAYOUT,
  ROW_LAYOUT_PRESETS,
  cloneLayout,
  layoutFromThreadList,
  legacyKeysFromLayout,
  matchingLayoutPreset,
  normalizeThreadRowLayout,
  normalizeThreadRowLayoutPref,
  type ThreadRowLayout,
  type ThreadRowLayoutPref,
} from "./threadRowLayout";
import { DEFAULT_ROW_QUICK, sanitizeRowQuick, type RowQuickAction, type RowQuickSlots } from "./rowQuickActions";
import {
  DEFAULT_BACKFILL,
  sanitizeBackfill,
  type BackfillPref,
} from "./backfillPlan";
import {
  clampLayoutBreakpoint,
  readLayoutMode,
  readLayoutTrigger,
  sanitizeVerticalRatio,
  VERTICAL_LAYOUT,
  type LayoutMode,
  type LayoutTrigger,
} from "./verticalLayout";
import { MODIFIED_SEND_ACTIONS, sanitizeModifiedSend, type ModifiedSendAction } from "./modifiedSend";
import {
  DEFAULT_APPLE_INTELLIGENCE_PREFS,
  sanitizeAppleIntelligencePrefs,
  type AppleIntelligencePrefs,
} from "./appleIntelligencePrefs";

export type { ThreadDensity, ThreadQuoteStyle, ThreadRunStyle, ThreadWidth };
export type { LayoutMode, LayoutTrigger };
export { THREAD_DENSITIES, THREAD_QUOTE_STYLES, THREAD_RUN_STYLES, THREAD_WIDTHS };

export type MessagePreviewLength = "small" | "medium" | "large" | "unlimited";
export type UnreadAccent =
  | "blue"
  | "indigo"
  | "purple"
  | "pink"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "gray";

export type OutgoingAccent = "z8l" | UnreadAccent;

export type WaitingDismissControl = "done" | "icon";

/** Extra action when a thread row is double-clicked. Single click still opens it. */
export type ThreadDoubleClick = "none" | "rename" | "archive" | "unread" | "pop";

/** Action for a middle-click on a thread row. Single click still opens it. */
export type ThreadMiddleClick = RowQuickAction | "rename";

export type AppPrefs = {
  sidebarOpen: boolean;
  conversationListOpen: boolean;
  inspectorOpen: boolean;
  sidebarWidth: number;
  conversationListWidth: number;
  inspectorWidth: number;
  desktopNotificationsEnabled: boolean;
  dockUnreadBadge: boolean;
  mutedThreadIDs: string[];
  mutedSenders: string[];
  messagePreviewLength: MessagePreviewLength;
  /** Settings › Thread list. Global: every account, normal and wide rows. Owns density and the unread style. */
  threadList: ThreadListSettings;
  /** Settings › Thread list › Customize. Lane layout for each row; the source of truth for what a row shows. */
  threadRowLayout: ThreadRowLayoutPref;
  unreadAccent: UnreadAccent;
  outgoingAccent: OutgoingAccent;
  legacySentMailbox: boolean;
  /** Settings › Sidebar. Off: hiding a category parks it. On: that unarchived mail lands in Inbox. */
  foldHiddenCategories: boolean;
  teamEmails: string[];
  threadRunStyle: ThreadRunStyle;
  threadQuoteStyle: ThreadQuoteStyle;
  threadDensity: ThreadDensity;
  /** Max width of the open thread and the composer. */
  threadWidth: ThreadWidth;
  threadAutoDigest: boolean;
  inboxSortMode: InboxSortMode;
  waitingEnabled: boolean;
  /** Sign-in code threads archive themselves about 30 seconds after they land. */
  otpAutoArchive: boolean;
  waitingDismissControl: WaitingDismissControl;
  threadSplitRatio: number;
  threadSplitCol1: number;
  threadSplitRow: number;
  /** What ⇧⌘C writes. The key itself is still a normal shortcut binding. */
  copyShortcutTarget: CopyShortcutTarget;
  threadDoubleClick: ThreadDoubleClick;
  threadMiddleClick: ThreadMiddleClick;
  /** Mailbox row ids. Empty means the built-in order. */
  sidebarMailboxOrder: string[];
  /** Section ids (external/spaces/labels) in sidebar order. Empty means built-in. */
  sidebarSectionOrder: string[];
  /** Label ids in sidebar order. Empty means alphabetical. */
  sidebarLabelOrder: string[];
  /** Parent label ids whose children are collapsed in the sidebar tree. */
  collapsedLabelIds: string[];
  /** Sidebar rows turned on or off by hand. Only differences from the built-in set are saved. */
  sidebarItems: Record<string, boolean>;
  /** The two hover buttons in a list row's left gutter. */
  rowQuickActions: RowQuickSlots;
  /** Horizontal split, vertical split, or single pane. */
  layoutMode: LayoutMode;
  /** What turns vertical layout on: the display, the window width, or the shortcut. */
  layoutTrigger: LayoutTrigger;
  /** Kept while the trigger is `manual`. Choosing Shortcut copies whatever is showing. */
  layoutManualVertical: boolean;
  /** Vertical while the window is this many pixels wide, or narrower. */
  layoutWidthBreakpoint: number;
  /** Top band's share of the vertical split. Pixel minimums are applied when it is drawn. */
  verticalSplitRatio: number;
  /** How far back the mailbox on screen keeps downloading. */
  backfill: BackfillPref;
  /** Deleting an @ name that added someone also removes that address from Cc. */
  mentionDropCc: boolean;
  /** A site icon with no photo fills the profile circle. Off, the icon sits in the middle. */
  avatarMarkFill: boolean;
  /** How solid the reply sheet is. 80 matches the built-in glass. */
  glassOpacity: number;
  /** `always` uploads into the saved folder. `ask` confirms before each Drive drop. */
  driveFolderMode: "always" | "ask";
  /** Saved Drive folder. Null until the first upload creates or picks one. */
  driveFolder: { id: string; name: string } | null;
  /** What ⇧⌘↵ does. ⌘↵ still sends on its own. */
  modifiedSend: ModifiedSendAction;
  /** Apple Intelligence master + per-feature switches (drafts, auto-fill, summaries). */
  appleIntelligence: AppleIntelligencePrefs;
  /** Keep the composer (and summary peek) visible while previewing an attachment. */
  composerDuringPreview: boolean;
  /** Opt-in crash reports to Supabase. Off unless the user turns it on. */
  crashReportsEnabled: boolean;
  /** Opt-in aggregate usage statistics. Off unless the user turns it on. */
  usageStatsEnabled: boolean;
  /** Telemetry disclosure version the user last answered. 0 = never asked. */
  telemetryConsentVersion: number;
  /** Labs › Larger search model (bge-base). Off = the default small model. Device-local, never synced. */
  labsLargerSearchModel: boolean;
  /**
   * Labs › Live typing. Off by default; device-local, never synced, so opting
   * in on one Mac does not opt in another. Text only flows to opted-in
   * visible participants in the thread. See typingStream.ts.
   */
  liveTyping: boolean;
  /** Thread keys (self + root Message-ID) where live typing is paused until resumed. Device-local. */
  liveTypingPausedThreads: string[];
};

export { MODIFIED_SEND_ACTIONS };
export type { ModifiedSendAction };
export type { AppleIntelligencePrefs };

/** Appearance › Thread list switches before Settings › Thread list. Read once to migrate, never written. */
export const LEGACY_UNREAD_KEYS = {
  unreadShowDot: "z8l.unreadShowDot",
  unreadShowBackground: "z8l.unreadShowBackground",
  unreadBold: "z8l.unreadBold",
} as const;

/** localStorage keys (Swift AppPreferences names, JSON-encoded where needed). */
export const PREF_KEYS = {
  sidebarOpen: "z8l.sidebarOpen",
  conversationListOpen: "z8l.conversationListOpen",
  inspectorOpen: "z8l.inspectorOpen",
  sidebarWidth: "z8l.sidebarWidth",
  conversationListWidth: "z8l.conversationListWidth",
  inspectorWidth: "z8l.inspectorWidth",
  desktopNotificationsEnabled: "z8l.desktopNotificationsEnabled",
  dockUnreadBadge: "z8l.dockUnreadBadge",
  mutedThreadIDs: "z8l.mutedThreadIDs",
  mutedSenders: "z8l.mutedSenders",
  messagePreviewLength: "z8l.messagePreviewLength",
  threadList: "z8l.threadList",
  threadRowLayout: "z8l.threadRowLayout",
  unreadAccent: "z8l.unreadAccent",
  outgoingAccent: "z8l.outgoingAccent",
  legacySentMailbox: "z8l.legacySentMailbox",
  foldHiddenCategories: "z8l.foldHiddenCategories",
  teamEmails: "z8l.teamEmails",
  threadRunStyle: "z8l.threadRunStyle",
  threadQuoteStyle: "z8l.threadQuoteStyle",
  threadDensity: "z8l.threadDensity",
  threadWidth: "z8l.threadWidth",
  threadAutoDigest: "z8l.threadAutoDigest",
  inboxSortMode: "z8l.inboxSortMode",
  waitingEnabled: "z8l.waitingEnabled",
  otpAutoArchive: "z8l.otpAutoArchive",
  waitingDismissControl: "z8l.waitingDismissControl",
  threadSplitRatio: "z8l.threadSplitRatio",
  threadSplitCol1: "z8l.threadSplitCol1",
  threadSplitRow: "z8l.threadSplitRow",
  copyShortcutTarget: "z8l.copyShortcutTarget",
  threadDoubleClick: "z8l.threadDoubleClick",
  threadMiddleClick: "z8l.threadMiddleClick",
  sidebarMailboxOrder: "z8l.sidebarMailboxOrder",
  sidebarSectionOrder: "z8l.sidebarSectionOrder",
  sidebarLabelOrder: "z8l.sidebarLabelOrder",
  collapsedLabelIds: "z8l.collapsedLabelIds",
  sidebarItems: "z8l.sidebarItems",
  rowQuickActions: "z8l.rowQuickActions",
  layoutMode: "z8l.layoutMode",
  layoutTrigger: "z8l.layoutTrigger",
  layoutManualVertical: "z8l.layoutManualVertical",
  layoutWidthBreakpoint: "z8l.layoutWidthBreakpoint",
  verticalSplitRatio: "z8l.verticalSplitRatio",
  backfill: "z8l.backfill",
  mentionDropCc: "z8l.mentionDropCc",
  avatarMarkFill: "z8l.avatarMarkFill",
  glassOpacity: "z8l.glassOpacity",
  driveFolderMode: "z8l.driveFolderMode",
  driveFolder: "z8l.driveFolder",
  modifiedSend: "z8l.modifiedSend",
  appleIntelligence: "z8l.appleIntelligence",
  composerDuringPreview: "z8l.composerDuringPreview",
  crashReportsEnabled: "z8l.crashReportsEnabled",
  usageStatsEnabled: "z8l.usageStatsEnabled",
  telemetryConsentVersion: "z8l.telemetryConsentVersion",
  labsLargerSearchModel: "z8l.labsLargerSearchModel",
  liveTyping: "z8l.liveTyping",
  liveTypingPausedThreads: "z8l.liveTypingPausedThreads",
} as const;

export const UNREAD_ACCENTS: { id: UnreadAccent; title: string; hex: string }[] = [
  { id: "blue", title: "Blue", hex: "5B9CFF" },
  { id: "indigo", title: "Indigo", hex: "818CF8" },
  { id: "purple", title: "Purple", hex: "C084FC" },
  { id: "pink", title: "Pink", hex: "F472B6" },
  { id: "red", title: "Red", hex: "F87171" },
  { id: "orange", title: "Orange", hex: "FB923C" },
  { id: "yellow", title: "Yellow", hex: "FFE374" },
  { id: "green", title: "Green", hex: "4ADE80" },
  { id: "teal", title: "Teal", hex: "2DD4BF" },
  { id: "gray", title: "Gray", hex: "94A3B8" },
];

export const OUTGOING_ACCENTS: { id: OutgoingAccent; title: string; hex: string }[] = [
  { id: "z8l", title: "z8l", hex: "3D7A59" },
  ...UNREAD_ACCENTS,
];

export const THREAD_DOUBLE_CLICKS: { id: ThreadDoubleClick; title: string; detail: string }[] = [
  { id: "none", title: "Nothing", detail: "Double-click does not run an action." },
  { id: "rename", title: "Rename", detail: "Rename the thread in place." },
  { id: "archive", title: "Archive", detail: "Archive the thread. In Archive, this restores it." },
  { id: "unread", title: "Unread", detail: "Mark the thread unread." },
  { id: "pop", title: "Pop out", detail: "Open the thread in its own window." },
];

export const THREAD_MIDDLE_CLICKS: { id: ThreadMiddleClick; title: string; detail: string }[] = [
  { id: "none", title: "Nothing", detail: "Middle-click does not run an action." },
  { id: "read", title: "Read / unread", detail: "Mark the thread read when it is unread, and unread when it is read." },
  { id: "archive", title: "Archive", detail: "Archive the thread. In Archive, this moves it back to the inbox." },
  { id: "trash", title: "Delete", detail: "Move the thread to Trash. Undo with ⌘Z." },
  { id: "todo", title: "To do", detail: "Add the thread to To do, or remove it from To do." },
  { id: "remind", title: "Remind me later", detail: "Open the remind picker." },
  { id: "pin", title: "Pin / unpin", detail: "Keep the thread at the top of the list." },
  { id: "mute", title: "Mute / unmute", detail: "Stop notifications for this thread." },
  { id: "spam", title: "Move to spam", detail: "In Spam, this becomes Not spam." },
  { id: "pop", title: "Pop out", detail: "Open the thread in its own window." },
  { id: "rename", title: "Rename", detail: "Rename the thread in place." },
];

export const WAITING_DISMISS_CONTROLS: { id: WaitingDismissControl; title: string; detail: string }[] = [
  { id: "done", title: "Done", detail: "A short Done label on waiting threads." },
  { id: "icon", title: "Icon", detail: "Reply arrow with a slash." },
];

export const PREVIEW_LENGTHS: { id: MessagePreviewLength; title: string; lines: number | null }[] = [
  { id: "small", title: "Small", lines: 1 },
  { id: "medium", title: "Medium", lines: 2 },
  { id: "large", title: "Large", lines: 4 },
  { id: "unlimited", title: "Unlimited", lines: null },
];

/** Pixel cap for a collapsed message body. Matches the reading-view CSS. */
export function previewBodyCap(length: MessagePreviewLength): number | null {
  if (length === "small") return 140;
  if (length === "medium") return 260;
  if (length === "large") return 440;
  return null;
}

const DEFAULTS: AppPrefs = {
  sidebarOpen: true,
  conversationListOpen: true,
  inspectorOpen: true,
  sidebarWidth: PANEL_LAYOUT.sidebar.default,
  conversationListWidth: PANEL_LAYOUT.conversationList.default,
  inspectorWidth: PANEL_LAYOUT.inspector.default,
  desktopNotificationsEnabled: true,
  dockUnreadBadge: true,
  mutedThreadIDs: [],
  mutedSenders: [],
  messagePreviewLength: "medium",
  threadList: DEFAULT_THREAD_LIST,
  threadRowLayout: { layout: DEFAULT_ROW_LAYOUT, preset: "classic", setAt: 0 },
  unreadAccent: "blue",
  outgoingAccent: "z8l",
  legacySentMailbox: false,
  foldHiddenCategories: false,
  teamEmails: [],
  threadRunStyle: "spine",
  threadQuoteStyle: "chips",
  threadDensity: "compact",
  threadWidth: "comfortable",
  threadAutoDigest: true,
  inboxSortMode: "z8l",
  waitingEnabled: true,
  otpAutoArchive: true,
  waitingDismissControl: "done",
  threadSplitRatio: 0.5,
  threadSplitCol1: 1 / 3,
  threadSplitRow: 0.5,
  copyShortcutTarget: "thread",
  threadDoubleClick: "none",
  threadMiddleClick: "none",
  sidebarMailboxOrder: [],
  sidebarSectionOrder: [],
  sidebarLabelOrder: [],
  collapsedLabelIds: [],
  sidebarItems: {},
  rowQuickActions: DEFAULT_ROW_QUICK,
  layoutMode: "horizontal",
  layoutTrigger: "display",
  layoutManualVertical: false,
  layoutWidthBreakpoint: VERTICAL_LAYOUT.breakpointDefault,
  verticalSplitRatio: VERTICAL_LAYOUT.defaultRatio,
  backfill: DEFAULT_BACKFILL,
  mentionDropCc: true,
  avatarMarkFill: true,
  glassOpacity: 80,
  driveFolderMode: "always",
  driveFolder: null,
  modifiedSend: "review",
  appleIntelligence: DEFAULT_APPLE_INTELLIGENCE_PREFS,
  composerDuringPreview: true,
  crashReportsEnabled: false,
  usageStatsEnabled: false,
  telemetryConsentVersion: 0,
  labsLargerSearchModel: false,
  liveTyping: false,
  liveTypingPausedThreads: [],
};

const listeners = new Set<() => void>();
let publishedTelemetry: { crash: boolean; usage: boolean } | null = null;
let publishedLargerSearchModel: boolean | null = null;
let prefs: AppPrefs = loadPrefs();
publishMailWatchPrefs(prefs);
publishTelemetryPrefs(prefs);
publishLargerSearchModel(prefs);
/** Layout to restore after a search list. Null means the user was already in single pane. */
let searchLayoutReturn: LayoutMode | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    if (stored === "0" || stored === "false") return false;
    if (stored === "1" || stored === "true") return true;
  } catch {
    /* ignore */
  }
  return fallback;
}

function readString<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    if (stored && (allowed as readonly string[]).includes(stored)) return stored as T;
  } catch {
    /* ignore */
  }
  return fallback;
}

function readRunStyle(): ThreadRunStyle {
  return "spine";
}

function readQuoteStyle(): ThreadQuoteStyle {
  try {
    if (localStorage.getItem(PREF_KEYS.threadQuoteStyle) === "toggle") return "peek";
  } catch {
    /* ignore */
  }
  return readString(
    PREF_KEYS.threadQuoteStyle,
    THREAD_QUOTE_STYLES.map((item) => item.id),
    DEFAULTS.threadQuoteStyle,
  );
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readStoredWidth(key: string, panel: "sidebar" | "conversationList" | "inspector"): number {
  try {
    return readPanelWidth(localStorage.getItem(key), panel);
  } catch {
    return PANEL_LAYOUT[panel].default;
  }
}

function loadPrefs(): AppPrefs {
  const threadList = readThreadList();
  const mutedThreadIDs = readJSON<string[]>(PREF_KEYS.mutedThreadIDs, []);
  const mutedSenders = readJSON<string[]>(PREF_KEYS.mutedSenders, []);
  const teamEmails = readJSON<string[]>(PREF_KEYS.teamEmails, []);
  return {
    sidebarOpen: readBool(PREF_KEYS.sidebarOpen, DEFAULTS.sidebarOpen),
    conversationListOpen: readBool(PREF_KEYS.conversationListOpen, DEFAULTS.conversationListOpen),
    inspectorOpen: readBool(PREF_KEYS.inspectorOpen, DEFAULTS.inspectorOpen),
    sidebarWidth: readStoredWidth(PREF_KEYS.sidebarWidth, "sidebar"),
    conversationListWidth: readStoredWidth(PREF_KEYS.conversationListWidth, "conversationList"),
    inspectorWidth: readStoredWidth(PREF_KEYS.inspectorWidth, "inspector"),
    desktopNotificationsEnabled: readBool(
      PREF_KEYS.desktopNotificationsEnabled,
      DEFAULTS.desktopNotificationsEnabled,
    ),
    dockUnreadBadge: readBool(PREF_KEYS.dockUnreadBadge, DEFAULTS.dockUnreadBadge),
    mutedThreadIDs: Array.isArray(mutedThreadIDs) ? mutedThreadIDs : [],
    mutedSenders: Array.isArray(mutedSenders) ? mutedSenders : [],
    messagePreviewLength: readString(
      PREF_KEYS.messagePreviewLength,
      PREVIEW_LENGTHS.map((item) => item.id),
      DEFAULTS.messagePreviewLength,
    ),
    threadList,
    threadRowLayout: readThreadRowLayout(threadList),
    unreadAccent: readString(
      PREF_KEYS.unreadAccent,
      UNREAD_ACCENTS.map((item) => item.id),
      DEFAULTS.unreadAccent,
    ),
    outgoingAccent: readString(
      PREF_KEYS.outgoingAccent,
      OUTGOING_ACCENTS.map((item) => item.id),
      DEFAULTS.outgoingAccent,
    ),
    legacySentMailbox: readBool(PREF_KEYS.legacySentMailbox, DEFAULTS.legacySentMailbox),
    foldHiddenCategories: readBool(PREF_KEYS.foldHiddenCategories, DEFAULTS.foldHiddenCategories),
    teamEmails: Array.isArray(teamEmails) ? teamEmails.map(normalizeEmail) : [],
    threadRunStyle: readRunStyle(),
    threadQuoteStyle: readQuoteStyle(),
    threadDensity: "compact",
    threadWidth: readString(
      PREF_KEYS.threadWidth,
      THREAD_WIDTHS.map((item) => item.id),
      DEFAULTS.threadWidth,
    ),
    threadAutoDigest: readBool(PREF_KEYS.threadAutoDigest, DEFAULTS.threadAutoDigest),
    inboxSortMode: readString(PREF_KEYS.inboxSortMode, ["z8l", "gmail"] as const, DEFAULTS.inboxSortMode),
    waitingEnabled: readBool(PREF_KEYS.waitingEnabled, DEFAULTS.waitingEnabled),
    otpAutoArchive: readBool(PREF_KEYS.otpAutoArchive, DEFAULTS.otpAutoArchive),
    waitingDismissControl: readString(
      PREF_KEYS.waitingDismissControl,
      WAITING_DISMISS_CONTROLS.map((item) => item.id),
      DEFAULTS.waitingDismissControl,
    ),
    threadSplitRatio: readStoredRatio(PREF_KEYS.threadSplitRatio, DEFAULTS.threadSplitRatio),
    threadSplitCol1: readStoredRatio(PREF_KEYS.threadSplitCol1, DEFAULTS.threadSplitCol1),
    threadSplitRow: readStoredRatio(PREF_KEYS.threadSplitRow, DEFAULTS.threadSplitRow),
    copyShortcutTarget: readString(
      PREF_KEYS.copyShortcutTarget,
      COPY_SHORTCUT_TARGETS.map((item) => item.id),
      DEFAULTS.copyShortcutTarget,
    ),
    threadDoubleClick: readString(
      PREF_KEYS.threadDoubleClick,
      THREAD_DOUBLE_CLICKS.map((item) => item.id),
      DEFAULTS.threadDoubleClick,
    ),
    threadMiddleClick: readString(
      PREF_KEYS.threadMiddleClick,
      THREAD_MIDDLE_CLICKS.map((item) => item.id),
      DEFAULTS.threadMiddleClick,
    ),
    sidebarMailboxOrder: sanitizeSidebarMailboxOrder(readJSON(PREF_KEYS.sidebarMailboxOrder, [])),
    sidebarSectionOrder: sanitizeSidebarSectionOrder(readJSON(PREF_KEYS.sidebarSectionOrder, [])),
    sidebarLabelOrder: sanitizeSidebarIdOrder(
      readJSON(scopedStorageKey(PREF_KEYS.sidebarLabelOrder), []),
    ),
    collapsedLabelIds: sanitizeCollapsedLabelIds(
      readJSON(scopedStorageKey(PREF_KEYS.collapsedLabelIds), []),
    ),
    sidebarItems: sanitizeSidebarItems(readJSON(PREF_KEYS.sidebarItems, {})),
    rowQuickActions: sanitizeRowQuick(readJSON(PREF_KEYS.rowQuickActions, DEFAULT_ROW_QUICK)),
    layoutMode: readLayoutMode(readStoredString(PREF_KEYS.layoutMode)),
    layoutTrigger: readLayoutTrigger(readStoredString(PREF_KEYS.layoutTrigger)),
    layoutManualVertical: readBool(PREF_KEYS.layoutManualVertical, DEFAULTS.layoutManualVertical),
    layoutWidthBreakpoint: readStoredBreakpoint(PREF_KEYS.layoutWidthBreakpoint),
    verticalSplitRatio: readStoredVerticalRatio(PREF_KEYS.verticalSplitRatio),
    backfill: sanitizeBackfill(readJSON(PREF_KEYS.backfill, DEFAULT_BACKFILL)),
    mentionDropCc: readBool(PREF_KEYS.mentionDropCc, DEFAULTS.mentionDropCc),
    avatarMarkFill: readBool(PREF_KEYS.avatarMarkFill, DEFAULTS.avatarMarkFill),
    glassOpacity: readGlassOpacity(PREF_KEYS.glassOpacity),
    driveFolderMode: readString(PREF_KEYS.driveFolderMode, ["always", "ask"] as const, DEFAULTS.driveFolderMode),
    driveFolder: sanitizeDriveFolder(readJSON(PREF_KEYS.driveFolder, null)),
    modifiedSend: sanitizeModifiedSend(readStoredString(PREF_KEYS.modifiedSend)),
    appleIntelligence: sanitizeAppleIntelligencePrefs(readJSON(PREF_KEYS.appleIntelligence, null)),
    composerDuringPreview: readBool(PREF_KEYS.composerDuringPreview, DEFAULTS.composerDuringPreview),
    crashReportsEnabled: readBool(PREF_KEYS.crashReportsEnabled, DEFAULTS.crashReportsEnabled),
    usageStatsEnabled: readBool(PREF_KEYS.usageStatsEnabled, DEFAULTS.usageStatsEnabled),
    telemetryConsentVersion: readConsentVersion(),
    labsLargerSearchModel: readBool(PREF_KEYS.labsLargerSearchModel, DEFAULTS.labsLargerSearchModel),
    liveTyping: readBool(PREF_KEYS.liveTyping, DEFAULTS.liveTyping),
    liveTypingPausedThreads: sanitizeLiveTypingPausedThreads(
      readJSON(scopedStorageKey(PREF_KEYS.liveTypingPausedThreads), []),
    ),
  };
}

function sanitizeLiveTypingPausedThreads(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 500))].slice(0, 500);
}

function sanitizeDriveFolder(value: unknown): { id: string; name: string } | null {
  if (!value || typeof value !== "object") return null;
  const id = (value as { id?: unknown }).id;
  const name = (value as { name?: unknown }).name;
  if (typeof id !== "string" || !id.trim() || typeof name !== "string" || !name.trim()) return null;
  return { id: id.trim(), name: name.trim() };
}

function readOptionalBool(key: string): boolean | null {
  try {
    const stored = localStorage.getItem(key);
    if (stored === "0" || stored === "false") return false;
    if (stored === "1" || stored === "true") return true;
  } catch {
    /* ignore */
  }
  return null;
}

/** Stored Thread list setting, or the old Appearance switches carried over the first time. */
function readThreadList(): ThreadListSettings {
  try {
    const raw = localStorage.getItem(PREF_KEYS.threadList);
    if (raw) return sanitizeThreadList(JSON.parse(raw));
  } catch {
    /* fall through to the migration */
  }
  return migrateThreadList({
    unreadShowDot: readOptionalBool(LEGACY_UNREAD_KEYS.unreadShowDot),
    unreadShowBackground: readOptionalBool(LEGACY_UNREAD_KEYS.unreadShowBackground),
    unreadBold: readOptionalBool(LEGACY_UNREAD_KEYS.unreadBold),
  });
}

/**
 * Stored row layout, or derived once from the old preset keys and saved, so the
 * migration happens exactly once and later preset-key changes cannot move rows.
 */
function readThreadRowLayout(tl: ThreadListSettings): ThreadRowLayoutPref {
  const derived: ThreadRowLayoutPref = {
    layout: layoutFromThreadList(tl),
    preset: matchingLayoutPreset(layoutFromThreadList(tl)) ?? "custom",
    setAt: 0,
  };
  try {
    const raw = localStorage.getItem(PREF_KEYS.threadRowLayout);
    if (raw) return normalizeThreadRowLayoutPref(JSON.parse(raw), derived);
    localStorage.setItem(PREF_KEYS.threadRowLayout, JSON.stringify(derived));
  } catch {
    /* ignore */
  }
  return derived;
}

function readStoredString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readStoredBreakpoint(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === "") return DEFAULTS.layoutWidthBreakpoint;
    return clampLayoutBreakpoint(Number(raw));
  } catch {
    return DEFAULTS.layoutWidthBreakpoint;
  }
}

function readStoredVerticalRatio(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === "") return DEFAULTS.verticalSplitRatio;
    return sanitizeVerticalRatio(Number(raw));
  } catch {
    return DEFAULTS.verticalSplitRatio;
  }
}

function readStoredRatio(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return readSplitRatio(raw);
  } catch {
    return fallback;
  }
}

function persistBool(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function persistJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

function persistString(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function clampGlassOpacity(value: number): number {
  if (!Number.isFinite(value)) return 80;
  return Math.min(100, Math.max(40, Math.round(value)));
}

function readGlassOpacity(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === "") return 80;
    return clampGlassOpacity(Number(raw));
  } catch {
    return 80;
  }
}

function readConsentVersion(): number {
  try {
    const raw = Number(localStorage.getItem(PREF_KEYS.telemetryConsentVersion));
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function persistNumber(key: string, value: number) {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    /* ignore */
  }
}

function persistFloat(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* ignore */
  }
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = Number.parseInt(hex, 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

export function accentHex(accent: UnreadAccent): string {
  return UNREAD_ACCENTS.find((item) => item.id === accent)?.hex ?? "5B9CFF";
}

export function outgoingAccentHex(accent: OutgoingAccent): string {
  return OUTGOING_ACCENTS.find((item) => item.id === accent)?.hex ?? "3D7A59";
}

export function applyListChrome(next: AppPrefs = prefs) {
  const root = document.documentElement;
  const unread = next.threadList.unread;
  if (next.threadList.unreadFill) root.dataset.unreadBg = "1";
  else delete root.dataset.unreadBg;
  applyColorTheme();
  // Pinned cells still read these; list rows style themselves from data-tl-unread.
  root.style.setProperty("--unread-weight", unread === "dot" ? "400" : "620");
  root.style.setProperty("--unread-dot-opacity", unread === "bold" ? "0" : "1");
  const outHex = outgoingAccentHex(next.outgoingAccent);
  const out = hexToRgb(outHex);
  root.style.setProperty("--out", `rgba(${out.r}, ${out.g}, ${out.b}, 0.22)`);
  root.dataset.threadRun = next.threadRunStyle;
  root.dataset.threadDensity = next.threadDensity;
  root.dataset.threadWidth = next.threadWidth;
  root.style.setProperty("--glass-opacity", `${clampGlassOpacity(next.glassOpacity)}%`);
  root.style.setProperty(PANEL_CSS_VARS.sidebar, `${next.sidebarWidth}px`);
  root.style.setProperty(PANEL_CSS_VARS.conversationList, `${next.conversationListWidth}px`);
  root.style.setProperty(PANEL_CSS_VARS.inspector, `${next.inspectorWidth}px`);
  applyStoredLayoutVars({
    col0: next.threadSplitRatio,
    col1: next.threadSplitCol1,
    row: next.threadSplitRow,
  });
}

function commit(next: AppPrefs) {
  next = {
    ...next,
    threadRunStyle: "spine",
    threadDensity: "compact",
    sidebarWidth: readPanelWidth(next.sidebarWidth, "sidebar"),
    conversationListWidth: readPanelWidth(next.conversationListWidth, "conversationList"),
    inspectorWidth: readPanelWidth(next.inspectorWidth, "inspector"),
    threadSplitRatio: readSplitRatio(next.threadSplitRatio),
    threadSplitCol1: readSplitRatio(next.threadSplitCol1),
    threadSplitRow: readSplitRatio(next.threadSplitRow),
    sidebarMailboxOrder: sanitizeSidebarMailboxOrder(next.sidebarMailboxOrder),
    sidebarSectionOrder: sanitizeSidebarSectionOrder(next.sidebarSectionOrder),
    sidebarLabelOrder: sanitizeSidebarIdOrder(next.sidebarLabelOrder),
    collapsedLabelIds: sanitizeCollapsedLabelIds(next.collapsedLabelIds),
    sidebarItems: sanitizeSidebarItems(next.sidebarItems),
    rowQuickActions: sanitizeRowQuick(next.rowQuickActions),
    layoutMode: readLayoutMode(next.layoutMode),
    layoutTrigger: readLayoutTrigger(next.layoutTrigger),
    layoutWidthBreakpoint: clampLayoutBreakpoint(next.layoutWidthBreakpoint),
    glassOpacity: clampGlassOpacity(next.glassOpacity),
    verticalSplitRatio: sanitizeVerticalRatio(next.verticalSplitRatio),
    backfill: sanitizeBackfill(next.backfill),
    appleIntelligence: sanitizeAppleIntelligencePrefs(next.appleIntelligence),
    threadRowLayout: normalizeThreadRowLayoutPref(next.threadRowLayout, DEFAULTS.threadRowLayout),
    threadList: (() => {
      const layoutPref = normalizeThreadRowLayoutPref(next.threadRowLayout, DEFAULTS.threadRowLayout);
      const base = sanitizeThreadList(next.threadList);
      return {
        ...base,
        ...legacyKeysFromLayout(layoutPref.layout),
        preset: layoutPref.preset,
        customBase: layoutPref.preset === "custom" ? base.customBase : layoutPref.preset,
      };
    })(),
  };
  prefs = next;
  persistBool(PREF_KEYS.sidebarOpen, next.sidebarOpen);
  persistBool(PREF_KEYS.conversationListOpen, next.conversationListOpen);
  persistBool(PREF_KEYS.inspectorOpen, next.inspectorOpen);
  persistNumber(PREF_KEYS.sidebarWidth, next.sidebarWidth);
  persistNumber(PREF_KEYS.conversationListWidth, next.conversationListWidth);
  persistNumber(PREF_KEYS.inspectorWidth, next.inspectorWidth);
  persistBool(PREF_KEYS.desktopNotificationsEnabled, next.desktopNotificationsEnabled);
  persistBool(PREF_KEYS.dockUnreadBadge, next.dockUnreadBadge);
  // Mutes are per-account local state: never write them to the legacy
  // unscoped keys, where the next account would inherit them.
  if (localStateAccount()) {
    persistJSON(scopedStorageKey(PREF_KEYS.mutedThreadIDs), next.mutedThreadIDs);
    persistJSON(scopedStorageKey(PREF_KEYS.mutedSenders), next.mutedSenders);
  }
  persistString(PREF_KEYS.messagePreviewLength, next.messagePreviewLength);
  persistJSON(PREF_KEYS.threadList, next.threadList);
  persistJSON(PREF_KEYS.threadRowLayout, next.threadRowLayout);
  persistString(PREF_KEYS.unreadAccent, next.unreadAccent);
  persistString(PREF_KEYS.outgoingAccent, next.outgoingAccent);
  persistBool(PREF_KEYS.legacySentMailbox, next.legacySentMailbox);
  persistBool(PREF_KEYS.foldHiddenCategories, next.foldHiddenCategories);
  persistJSON(PREF_KEYS.teamEmails, next.teamEmails);
  persistString(PREF_KEYS.threadRunStyle, next.threadRunStyle);
  persistString(PREF_KEYS.threadQuoteStyle, next.threadQuoteStyle);
  persistString(PREF_KEYS.threadDensity, next.threadDensity);
  persistString(PREF_KEYS.threadWidth, next.threadWidth);
  persistBool(PREF_KEYS.threadAutoDigest, next.threadAutoDigest);
  persistString(PREF_KEYS.inboxSortMode, next.inboxSortMode);
  persistBool(PREF_KEYS.waitingEnabled, next.waitingEnabled);
  persistBool(PREF_KEYS.otpAutoArchive, next.otpAutoArchive);
  persistString(PREF_KEYS.waitingDismissControl, next.waitingDismissControl);
  persistFloat(PREF_KEYS.threadSplitRatio, next.threadSplitRatio);
  persistFloat(PREF_KEYS.threadSplitCol1, next.threadSplitCol1);
  persistFloat(PREF_KEYS.threadSplitRow, next.threadSplitRow);
  persistString(PREF_KEYS.copyShortcutTarget, next.copyShortcutTarget);
  persistString(PREF_KEYS.threadDoubleClick, next.threadDoubleClick);
  persistString(PREF_KEYS.threadMiddleClick, next.threadMiddleClick);
  persistJSON(PREF_KEYS.sidebarMailboxOrder, next.sidebarMailboxOrder);
  persistJSON(PREF_KEYS.sidebarSectionOrder, next.sidebarSectionOrder);
  // Label order/collapsed ids are per-account (Gmail label ids differ by
  // account): never write them to the legacy unscoped keys.
  if (localStateAccount()) {
    persistJSON(scopedStorageKey(PREF_KEYS.sidebarLabelOrder), next.sidebarLabelOrder);
    persistJSON(scopedStorageKey(PREF_KEYS.collapsedLabelIds), next.collapsedLabelIds);
  }
  persistJSON(PREF_KEYS.sidebarItems, next.sidebarItems);
  persistJSON(PREF_KEYS.rowQuickActions, next.rowQuickActions);
  persistString(PREF_KEYS.layoutMode, searchLayoutReturn ?? next.layoutMode);
  persistString(PREF_KEYS.layoutTrigger, next.layoutTrigger);
  persistBool(PREF_KEYS.layoutManualVertical, next.layoutManualVertical);
  persistNumber(PREF_KEYS.layoutWidthBreakpoint, next.layoutWidthBreakpoint);
  persistFloat(PREF_KEYS.verticalSplitRatio, next.verticalSplitRatio);
  persistJSON(PREF_KEYS.backfill, next.backfill);
  persistBool(PREF_KEYS.mentionDropCc, next.mentionDropCc);
  persistBool(PREF_KEYS.avatarMarkFill, next.avatarMarkFill);
  persistNumber(PREF_KEYS.glassOpacity, next.glassOpacity);
  persistString(PREF_KEYS.driveFolderMode, next.driveFolderMode);
  persistJSON(PREF_KEYS.driveFolder, next.driveFolder);
  persistString(PREF_KEYS.modifiedSend, next.modifiedSend);
  persistJSON(PREF_KEYS.appleIntelligence, next.appleIntelligence);
  persistBool(PREF_KEYS.composerDuringPreview, next.composerDuringPreview);
  persistBool(PREF_KEYS.crashReportsEnabled, next.crashReportsEnabled);
  persistBool(PREF_KEYS.usageStatsEnabled, next.usageStatsEnabled);
  persistNumber(PREF_KEYS.telemetryConsentVersion, next.telemetryConsentVersion);
  persistBool(PREF_KEYS.labsLargerSearchModel, next.labsLargerSearchModel);
  persistBool(PREF_KEYS.liveTyping, next.liveTyping);
  if (localStateAccount()) {
    persistJSON(scopedStorageKey(PREF_KEYS.liveTypingPausedThreads), sanitizeLiveTypingPausedThreads(next.liveTypingPausedThreads));
  }
  applyListChrome(next);
  publishMailWatchPrefs(next);
  publishTelemetryPrefs(next);
  publishLargerSearchModel(next);
  emit();
}

function publishMailWatchPrefs(next: AppPrefs) {
  if (typeof window === "undefined") return;
  void desktopAPI()?.setMailWatchPrefs?.({
    enabled: next.desktopNotificationsEnabled,
    mutedSenders: next.mutedSenders,
    mutedThreadIDs: next.mutedThreadIDs,
    skipLabelIds: hiddenCategoryLabelIds(parkedInboxTabs(next)),
  });
}

/** Tell main about the telemetry toggles, only when they actually change. */
function publishTelemetryPrefs(next: AppPrefs) {
  const crash = next.crashReportsEnabled;
  const usage = next.usageStatsEnabled;
  if (publishedTelemetry?.crash === crash && publishedTelemetry?.usage === usage) {
    return;
  }
  publishedTelemetry = { crash, usage };
  if (typeof window === "undefined") return;
  const api = desktopAPI();
  if (!api) return;
  // Main's handler is a no-op for unchanged toggles, so the first publish
  // after launch only repairs drift between prefs and main's state file.
  void api.setCrashReportsEnabled?.(crash);
  void api.setUsageStatsEnabled?.(usage);
}

/** Tell main about the Labs model choice, only when it actually changes. Main restarts search on a flip. */
function publishLargerSearchModel(next: AppPrefs) {
  if (publishedLargerSearchModel === next.labsLargerSearchModel) return;
  publishedLargerSearchModel = next.labsLargerSearchModel;
  if (typeof window === "undefined") return;
  // Main's handler is a no-op for an unchanged value, so the first publish after launch only
  // repairs drift between this pref and main's local-search.json.
  void desktopAPI()?.localSearch?.setLargerModel?.(next.labsLargerSearchModel);
}

export function subscribeAppPrefs(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAppPrefs() {
  return prefs;
}

export function useAppPrefs() {
  return useSyncExternalStore(subscribeAppPrefs, getAppPrefs, getAppPrefs);
}

/** Re-read localStorage after a remote settings apply. */
export function reloadAppPrefs(): void {
  prefs = loadPrefs();
  applyListChrome(prefs);
  publishLargerSearchModel(prefs);
  emit();
}

// Pure window geometry: changed by dragging, not a feature choice, and
// far too chatty to report even coalesced.
const UNREPORTED_PREF_KEYS = new Set([
  "sidebarWidth",
  "conversationListWidth",
  "inspectorWidth",
  "threadSplitRatio",
  "threadSplitCol1",
  "threadSplitRow",
  "verticalSplitRatio",
]);

export function patchAppPrefs(patch: Partial<AppPrefs> | ((prev: AppPrefs) => AppPrefs)) {
  const prev = prefs;
  const next = typeof patch === "function" ? patch(prefs) : { ...prefs, ...patch };
  if (typeof patch !== "function" && Object.prototype.hasOwnProperty.call(patch, "layoutMode")) {
    searchLayoutReturn = null;
  }
  commit(next);
  // Changed keys only — never values (several prefs hold addresses, label
  // ids, or folder names). The one exception is a theme key, whose value
  // is a fixed enum; theme mode itself lives in theme.ts setTheme.
  const changedKeys = (Object.keys(next) as (keyof AppPrefs)[]).filter(
    (key) => next[key] !== prev[key] && !UNREPORTED_PREF_KEYS.has(key),
  );
  const themeValue = (next as Record<string, unknown>).theme;
  for (const key of changedKeys) {
    track("feature_used", {
      feature: "setting_changed",
      setting: key,
      // Theme is the one value sent, and only as its fixed enum.
      ...(/theme/i.test(key) && typeof themeValue === "string" ? { result: themeValue } : {}),
    });
  }
}

/** Search results use the full-width list. A split layout comes back when a result opens. */
export function beginSearchResultsLayout(): void {
  if (searchLayoutReturn != null) return;
  const mode = readLayoutMode(prefs.layoutMode);
  if (mode === "single") return;
  searchLayoutReturn = mode;
  prefs = { ...prefs, layoutMode: "single" };
  emit();
}

/** Put the saved layout back. No-op when the search list did not change it. */
export function endSearchResultsLayout(): void {
  const restore = searchLayoutReturn;
  if (!restore) return;
  searchLayoutReturn = null;
  if (readLayoutMode(prefs.layoutMode) !== "single") return;
  prefs = { ...prefs, layoutMode: restore };
  emit();
}

export function setSidebarOpen(open: boolean) {
  patchAppPrefs({ sidebarOpen: open });
}

export function toggleSidebar() {
  patchAppPrefs({ sidebarOpen: !prefs.sidebarOpen });
}

export function setInspectorOpen(open: boolean) {
  patchAppPrefs({ inspectorOpen: open });
}

export function toggleInspector() {
  patchAppPrefs({ inspectorOpen: !prefs.inspectorOpen });
}

export function toggleConversationList() {
  patchAppPrefs({ conversationListOpen: !prefs.conversationListOpen });
}

export function isThreadMuted(id: string): boolean {
  return prefs.mutedThreadIDs.includes(id);
}

export function setThreadMuted(id: string, muted: boolean) {
  patchAppPrefs((prev) => {
    const set = new Set(prev.mutedThreadIDs);
    if (muted) set.add(id);
    else set.delete(id);
    return { ...prev, mutedThreadIDs: [...set] };
  });
}

export function isSenderMuted(email: string): boolean {
  const key = normalizeEmail(email);
  if (!key) return false;
  return prefs.mutedSenders.some((rule) => (rule.startsWith("@") ? key.endsWith(rule) : key === rule));
}

export function normalizedMuteRule(raw: string): string | null {
  const trimmed = normalizeEmail(raw);
  if (!trimmed) return null;
  if (trimmed.startsWith("@")) {
    const domain = trimmed.slice(1);
    if (!domain.includes(".") || domain.includes("@")) return null;
    return `@${domain}`;
  }
  return isValidEmail(trimmed) ? trimmed : null;
}

export function addMutedSender(raw: string): boolean {
  const rule = normalizedMuteRule(raw);
  if (!rule) return false;
  if (prefs.mutedSenders.includes(rule)) return true;
  patchAppPrefs({ mutedSenders: [...prefs.mutedSenders, rule].sort() });
  return true;
}

export function removeMutedSender(rule: string) {
  patchAppPrefs({ mutedSenders: prefs.mutedSenders.filter((item) => item !== rule) });
}

export function addTeamMember(raw: string, selfEmails: Iterable<string>): "added" | "self" | "invalid" | "exists" {
  const email = normalizeEmail(raw);
  if (!isValidEmail(email)) return "invalid";
  const selves = new Set([...selfEmails].map(normalizeEmail));
  if (selves.has(email)) return "self";
  if (prefs.teamEmails.includes(email)) return "exists";
  patchAppPrefs({ teamEmails: [...prefs.teamEmails, email].sort() });
  return "added";
}

export function removeTeamMember(email: string) {
  const key = normalizeEmail(email);
  patchAppPrefs({ teamEmails: prefs.teamEmails.filter((item) => item !== key) });
}

export async function requestDesktopNotifications(): Promise<NotificationPermission> {
  const api = desktopAPI();
  if (api?.requestNotificationAccess) {
    const access = await api.requestNotificationAccess();
    if (!access.supported) return "denied";
    return access.permission;
  }
  if (api?.showNotification) {
    try {
      const result = await api.showNotification({
        title: "z8l",
        body: "Notifications are on.",
      });
      if (result && typeof result === "object" && "ok" in result) {
        if (result.ok) return "granted";
        if (result.reason === "denied" || result.reason === "unsupported") return "denied";
        return "default";
      }
      return "granted";
    } catch {
      return "denied";
    }
  }
  if (typeof Notification === "undefined") return "denied";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  return Notification.requestPermission();
}

export function applyDockBadge(count: number) {
  const api = desktopAPI();
  if (!api?.setBadgeCount) return;
  const value = prefs.dockUnreadBadge ? Math.max(0, count) : 0;
  void api.setBadgeCount(value);
}

applyListChrome(prefs);

// Account switch / sign-out: swap in that account's mutes and label order (or none).
subscribeLocalStateAccount((account, previous) => {
  if (account && !previous) {
    claimLegacyStorage(PREF_KEYS.mutedThreadIDs);
    claimLegacyStorage(PREF_KEYS.mutedSenders);
    claimLegacyStorage(PREF_KEYS.sidebarLabelOrder);
    claimLegacyStorage(PREF_KEYS.collapsedLabelIds);
  }
  const mutedThreadIDs = account ? readJSON<string[]>(scopedStorageKey(PREF_KEYS.mutedThreadIDs), []) : [];
  const mutedSenders = account ? readJSON<string[]>(scopedStorageKey(PREF_KEYS.mutedSenders), []) : [];
  commit({
    ...prefs,
    mutedThreadIDs: Array.isArray(mutedThreadIDs) ? mutedThreadIDs : [],
    mutedSenders: Array.isArray(mutedSenders) ? mutedSenders : [],
    sidebarLabelOrder: account
      ? sanitizeSidebarIdOrder(readJSON(scopedStorageKey(PREF_KEYS.sidebarLabelOrder), []))
      : [],
    collapsedLabelIds: account
      ? sanitizeCollapsedLabelIds(readJSON(scopedStorageKey(PREF_KEYS.collapsedLabelIds), []))
      : [],
    liveTypingPausedThreads: account
      ? sanitizeLiveTypingPausedThreads(readJSON(scopedStorageKey(PREF_KEYS.liveTypingPausedThreads), []))
      : [],
  });
});

/** Settings › Thread list: density, unread style and unread fill. Layout lives in threadRowLayout. */
export function patchThreadListPrefs(patch: Partial<ThreadListSettings>) {
  patchAppPrefs((prev) => ({
    ...prev,
    threadList: {
      ...prev.threadList,
      ...(patch.density !== undefined ? { density: patch.density } : {}),
      ...(patch.unread !== undefined ? { unread: patch.unread } : {}),
      ...(patch.unreadFill !== undefined ? { unreadFill: patch.unreadFill } : {}),
    },
  }));
}

/** Settings › Thread list › Customize: a drag, form change or spacer. Applies live; any change is Custom unless it lands back on a preset. */
export function setThreadRowLayout(layout: ThreadRowLayout) {
  const normalized = normalizeThreadRowLayout(layout);
  patchAppPrefs({
    threadRowLayout: { layout: normalized, preset: matchingLayoutPreset(normalized) ?? "custom", setAt: Date.now() },
  });
}

/** Settings › Thread list: pick a preset layout, with its density and unread style. */
export function setThreadListPreset(preset: ThreadListPresetId) {
  patchAppPrefs((prev) => {
    if (preset === "custom") {
      return { ...prev, threadRowLayout: { ...prev.threadRowLayout, preset: "custom" as const, setAt: Date.now() } };
    }
    const row = THREAD_LIST_PRESETS[preset];
    return {
      ...prev,
      threadList: { ...prev.threadList, density: row.density, unread: row.unread },
      threadRowLayout: { layout: cloneLayout(ROW_LAYOUT_PRESETS[preset]), preset, setAt: Date.now() },
    };
  });
}

/** Settings › Thread list › Reset to default (Classic layout, density and unread style). */
export function resetThreadListPrefs() {
  setThreadListPreset("classic");
}
