import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import { isValidEmail, normalizeEmail } from "./teamAlignment";
import {
  THREAD_DENSITIES,
  THREAD_QUOTE_STYLES,
  THREAD_RUN_STYLES,
  type ThreadDensity,
  type ThreadQuoteStyle,
  type ThreadRunStyle,
} from "./threadDisplay";

export type { ThreadDensity, ThreadQuoteStyle, ThreadRunStyle };
export { THREAD_DENSITIES, THREAD_QUOTE_STYLES, THREAD_RUN_STYLES };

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

export type AppPrefs = {
  sidebarOpen: boolean;
  conversationListOpen: boolean;
  inspectorOpen: boolean;
  desktopNotificationsEnabled: boolean;
  dockUnreadBadge: boolean;
  mutedThreadIDs: string[];
  mutedSenders: string[];
  messagePreviewLength: MessagePreviewLength;
  unreadShowDot: boolean;
  unreadShowBackground: boolean;
  unreadBold: boolean;
  unreadAccent: UnreadAccent;
  legacySentMailbox: boolean;
  teamEmails: string[];
  threadRunStyle: ThreadRunStyle;
  threadQuoteStyle: ThreadQuoteStyle;
  threadDensity: ThreadDensity;
  threadAutoDigest: boolean;
};

/** localStorage keys (Swift AppPreferences names, JSON-encoded where needed). */
export const PREF_KEYS = {
  sidebarOpen: "z8l.sidebarOpen",
  conversationListOpen: "z8l.conversationListOpen",
  inspectorOpen: "z8l.inspectorOpen",
  desktopNotificationsEnabled: "z8l.desktopNotificationsEnabled",
  dockUnreadBadge: "z8l.dockUnreadBadge",
  mutedThreadIDs: "z8l.mutedThreadIDs",
  mutedSenders: "z8l.mutedSenders",
  messagePreviewLength: "z8l.messagePreviewLength",
  unreadShowDot: "z8l.unreadShowDot",
  unreadShowBackground: "z8l.unreadShowBackground",
  unreadBold: "z8l.unreadBold",
  unreadAccent: "z8l.unreadAccent",
  legacySentMailbox: "z8l.legacySentMailbox",
  teamEmails: "z8l.teamEmails",
  threadRunStyle: "z8l.threadRunStyle",
  threadQuoteStyle: "z8l.threadQuoteStyle",
  threadDensity: "z8l.threadDensity",
  threadAutoDigest: "z8l.threadAutoDigest",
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

export const PREVIEW_LENGTHS: { id: MessagePreviewLength; title: string; lines: number | null }[] = [
  { id: "small", title: "Small", lines: 1 },
  { id: "medium", title: "Medium", lines: 2 },
  { id: "large", title: "Large", lines: 4 },
  { id: "unlimited", title: "Unlimited", lines: null },
];

const DEFAULTS: AppPrefs = {
  sidebarOpen: true,
  conversationListOpen: true,
  inspectorOpen: true,
  desktopNotificationsEnabled: true,
  dockUnreadBadge: true,
  mutedThreadIDs: [],
  mutedSenders: [],
  messagePreviewLength: "medium",
  unreadShowDot: true,
  unreadShowBackground: false,
  unreadBold: true,
  unreadAccent: "blue",
  legacySentMailbox: false,
  teamEmails: [],
  threadRunStyle: "spine",
  threadQuoteStyle: "chips",
  threadDensity: "compact",
  threadAutoDigest: true,
};

const listeners = new Set<() => void>();
let prefs: AppPrefs = loadPrefs();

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
  try {
    if (localStorage.getItem(PREF_KEYS.threadRunStyle) === "overlap") return "spine";
  } catch {
    /* ignore */
  }
  return readString(
    PREF_KEYS.threadRunStyle,
    THREAD_RUN_STYLES.map((item) => item.id),
    DEFAULTS.threadRunStyle,
  );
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

function loadPrefs(): AppPrefs {
  const mutedThreadIDs = readJSON<string[]>(PREF_KEYS.mutedThreadIDs, []);
  const mutedSenders = readJSON<string[]>(PREF_KEYS.mutedSenders, []);
  const teamEmails = readJSON<string[]>(PREF_KEYS.teamEmails, []);
  return {
    sidebarOpen: readBool(PREF_KEYS.sidebarOpen, DEFAULTS.sidebarOpen),
    conversationListOpen: readBool(PREF_KEYS.conversationListOpen, DEFAULTS.conversationListOpen),
    inspectorOpen: readBool(PREF_KEYS.inspectorOpen, DEFAULTS.inspectorOpen),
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
    unreadShowDot: readBool(PREF_KEYS.unreadShowDot, DEFAULTS.unreadShowDot),
    unreadShowBackground: readBool(PREF_KEYS.unreadShowBackground, DEFAULTS.unreadShowBackground),
    unreadBold: readBool(PREF_KEYS.unreadBold, DEFAULTS.unreadBold),
    unreadAccent: readString(
      PREF_KEYS.unreadAccent,
      UNREAD_ACCENTS.map((item) => item.id),
      DEFAULTS.unreadAccent,
    ),
    legacySentMailbox: readBool(PREF_KEYS.legacySentMailbox, DEFAULTS.legacySentMailbox),
    teamEmails: Array.isArray(teamEmails) ? teamEmails.map(normalizeEmail) : [],
    threadRunStyle: readRunStyle(),
    threadQuoteStyle: readQuoteStyle(),
    threadDensity: readString(
      PREF_KEYS.threadDensity,
      THREAD_DENSITIES.map((item) => item.id),
      DEFAULTS.threadDensity,
    ),
    threadAutoDigest: readBool(PREF_KEYS.threadAutoDigest, DEFAULTS.threadAutoDigest),
  };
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

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = Number.parseInt(hex, 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

export function accentHex(accent: UnreadAccent): string {
  return UNREAD_ACCENTS.find((item) => item.id === accent)?.hex ?? "5B9CFF";
}

export function applyListChrome(next: AppPrefs = prefs) {
  const root = document.documentElement;
  const hex = accentHex(next.unreadAccent);
  const { r, g, b } = hexToRgb(hex);
  const lines = PREVIEW_LENGTHS.find((item) => item.id === next.messagePreviewLength)?.lines;
  root.style.setProperty("--unread-accent", `#${hex}`);
  root.style.setProperty("--unread-accent-bg", `rgba(${r}, ${g}, ${b}, 0.22)`);
  root.style.setProperty("--unread-row-bg", next.unreadShowBackground ? `rgba(${r}, ${g}, ${b}, 0.22)` : "transparent");
  root.style.setProperty("--unread-weight", next.unreadBold ? "620" : "400");
  root.style.setProperty("--unread-dot-opacity", next.unreadShowDot ? "1" : "0");
  if (lines == null) {
    root.style.setProperty("--conv-snippet-lines", "none");
    root.dataset.preview = "unlimited";
  } else {
    root.style.setProperty("--conv-snippet-lines", String(lines));
    root.dataset.preview = next.messagePreviewLength;
  }
  root.dataset.threadRun = next.threadRunStyle;
  root.dataset.threadDensity = next.threadDensity;
}

function commit(next: AppPrefs) {
  prefs = next;
  persistBool(PREF_KEYS.sidebarOpen, next.sidebarOpen);
  persistBool(PREF_KEYS.conversationListOpen, next.conversationListOpen);
  persistBool(PREF_KEYS.inspectorOpen, next.inspectorOpen);
  persistBool(PREF_KEYS.desktopNotificationsEnabled, next.desktopNotificationsEnabled);
  persistBool(PREF_KEYS.dockUnreadBadge, next.dockUnreadBadge);
  persistJSON(PREF_KEYS.mutedThreadIDs, next.mutedThreadIDs);
  persistJSON(PREF_KEYS.mutedSenders, next.mutedSenders);
  persistString(PREF_KEYS.messagePreviewLength, next.messagePreviewLength);
  persistBool(PREF_KEYS.unreadShowDot, next.unreadShowDot);
  persistBool(PREF_KEYS.unreadShowBackground, next.unreadShowBackground);
  persistBool(PREF_KEYS.unreadBold, next.unreadBold);
  persistString(PREF_KEYS.unreadAccent, next.unreadAccent);
  persistBool(PREF_KEYS.legacySentMailbox, next.legacySentMailbox);
  persistJSON(PREF_KEYS.teamEmails, next.teamEmails);
  persistString(PREF_KEYS.threadRunStyle, next.threadRunStyle);
  persistString(PREF_KEYS.threadQuoteStyle, next.threadQuoteStyle);
  persistString(PREF_KEYS.threadDensity, next.threadDensity);
  persistBool(PREF_KEYS.threadAutoDigest, next.threadAutoDigest);
  applyListChrome(next);
  emit();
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

export function patchAppPrefs(patch: Partial<AppPrefs> | ((prev: AppPrefs) => AppPrefs)) {
  const next = typeof patch === "function" ? patch(prefs) : { ...prefs, ...patch };
  commit(next);
}

export function setSidebarOpen(open: boolean) {
  patchAppPrefs({ sidebarOpen: open });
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
  if (api?.showNotification) {
    if (api.notificationAccess) {
      const access = await api.notificationAccess();
      if (!access.supported) return "denied";
    }
    return "granted";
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
