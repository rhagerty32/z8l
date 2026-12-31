import type { ShortcutBinding } from "./shortcuts";
import { bindingsEqual, saveLabelBindings } from "./shortcuts";
import { scopedStorageKey } from "./localStateAccount.ts";
import type { Conversation, GmailLabel, GmailLabelColor } from "./types";

export const LABEL_HOTKEYS_KEY = "z8l.labelHotkeys";
export const GMAIL_LABELS_KEY = "z8l.gmailLabels";
export const CONVERSATION_LABELS_KEY = "z8l.conversationLabels";

/** Renderer label state is per Gmail account; legacy keys are claimed by the first account (see localStateAccount). */
export const ACCOUNT_SCOPED_LABEL_KEYS = [GMAIL_LABELS_KEY, CONVERSATION_LABELS_KEY, LABEL_HOTKEYS_KEY] as const;

function scopedKey(base: string): string {
  return scopedStorageKey(base);
}

export const GMAIL_LABEL_PALETTE: GmailLabelColor[] = [
  { backgroundColor: "#000000", textColor: "#ffffff" },
  { backgroundColor: "#434343", textColor: "#ffffff" },
  { backgroundColor: "#666666", textColor: "#ffffff" },
  { backgroundColor: "#999999", textColor: "#ffffff" },
  { backgroundColor: "#cccccc", textColor: "#000000" },
  { backgroundColor: "#efefef", textColor: "#000000" },
  { backgroundColor: "#fb4c2f", textColor: "#ffffff" },
  { backgroundColor: "#ffad47", textColor: "#000000" },
  { backgroundColor: "#fad165", textColor: "#000000" },
  { backgroundColor: "#16a766", textColor: "#ffffff" },
  { backgroundColor: "#43d692", textColor: "#000000" },
  { backgroundColor: "#4a86e8", textColor: "#ffffff" },
  { backgroundColor: "#a479e2", textColor: "#ffffff" },
  { backgroundColor: "#f691b2", textColor: "#000000" },
  { backgroundColor: "#cc3a21", textColor: "#ffffff" },
  { backgroundColor: "#eaa041", textColor: "#000000" },
  { backgroundColor: "#f2c960", textColor: "#000000" },
  { backgroundColor: "#149e60", textColor: "#ffffff" },
  { backgroundColor: "#3c78d8", textColor: "#ffffff" },
  { backgroundColor: "#8e63ce", textColor: "#ffffff" },
  { backgroundColor: "#e07798", textColor: "#ffffff" },
  { backgroundColor: "#ac2b16", textColor: "#ffffff" },
  { backgroundColor: "#0b804b", textColor: "#ffffff" },
  { backgroundColor: "#285bac", textColor: "#ffffff" },
  { backgroundColor: "#653e9b", textColor: "#ffffff" },
  { backgroundColor: "#b65775", textColor: "#ffffff" },
];


/** Colors z8l shipped that Gmail never accepted, mapped to the nearest allowed value. */
const LABEL_COLOR_ALIASES: Record<string, string> = { "#149e5e": "#149e60" };

export function normalizeLabelColorValue(value: string): string {
  const lower = value.trim().toLowerCase();
  return LABEL_COLOR_ALIASES[lower] ?? lower;
}

export function normalizeLabelColor(color: GmailLabelColor | null | undefined): GmailLabelColor | null {
  if (!color?.backgroundColor) return null;
  return {
    backgroundColor: normalizeLabelColorValue(color.backgroundColor),
    textColor: normalizeLabelColorValue(color.textColor || "#ffffff"),
  };
}

const RESERVED_LABEL_NAMES = new Set([
  "inbox", "sent", "sent mail", "draft", "drafts", "spam", "trash", "unread", "starred",
  "important", "chat", "chats", "all mail", "scheduled", "snoozed", "muted",
]);

/**
 * Normalize a user label name: trim each "/" segment, reject empty segments
 * and Gmail-reserved names with a friendly message. Display case is kept.
 * Mirrors normalizeLabelName in electron/gmailApi.ts (the write-side guard).
 */
export function normalizeLabelName(name: unknown): string {
  const raw = typeof name === "string" ? name : "";
  const segments = raw.split("/").map((segment) => segment.trim());
  if (segments.every((segment) => !segment)) throw new Error("Enter a label name.");
  if (segments.some((segment) => !segment)) {
    throw new Error("Label names can't have an empty part — check for a leading, trailing, or double “/”.");
  }
  if (segments.some((segment) => /[\u0000-\u001f\u007f]/.test(segment))) {
    throw new Error("Label names can't contain control characters.");
  }
  const first = segments[0]!.toLowerCase();
  if (first.startsWith("[gmail]") || first.startsWith("[imap]")) {
    throw new Error("That name is reserved by Gmail. Pick a different label name.");
  }
  if (segments.length === 1 && RESERVED_LABEL_NAMES.has(first)) {
    throw new Error(`“${segments[0]}” is reserved by Gmail. Pick a different label name.`);
  }
  return segments.join("/");
}

export function labelNameProblem(name: unknown): string | null {
  try {
    normalizeLabelName(name);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Enter a label name.";
  }
}

/** How long a local rename/color overlay may mask Gmail's catalog before Gmail wins. */
export const PENDING_LABEL_EDIT_TTL_MS = 2 * 60 * 1000;

export type PendingLabelEdit<T> = { value: T; at: number };

export function prunePendingLabelEdits<T>(
  pending: Map<string, PendingLabelEdit<T>>,
  now: number,
  ttlMs: number = PENDING_LABEL_EDIT_TTL_MS,
): void {
  for (const [id, edit] of pending) {
    if (now - edit.at > ttlMs) pending.delete(id);
  }
}

/** Drop hotkeys/order entries for labels that no longer exist. */
export function pruneLabelHotkeys(
  hotkeys: Record<string, ShortcutBinding>,
  labels: readonly GmailLabel[],
): Record<string, ShortcutBinding> {
  const ids = new Set(labels.map((label) => label.id));
  const next: Record<string, ShortcutBinding> = {};
  for (const [id, binding] of Object.entries(hotkeys)) {
    if (ids.has(id)) next[id] = binding;
  }
  return next;
}

export function pruneLabelOrder(order: readonly string[], labels: readonly GmailLabel[]): string[] {
  const ids = new Set(labels.map((label) => label.id));
  return order.filter((id) => ids.has(id));
}

const DUMMY_LABEL_IDS = new Set(["local-invoices", "local-work"]);
const DUMMY_THREAD_IDS = new Set([
  "11111111-1111-1111-1111-111111111111",
  "22222222-2222-2222-2222-222222222222",
  "33333333-3333-3333-3333-333333333333",
  "44444444-4444-4444-4444-444444444444",
  "55555555-5555-5555-5555-555555555555",
  "66666666-6666-6666-6666-666666666666",
  "77777777-7777-7777-7777-777777777777",
  "88888888-8888-8888-8888-888888888888",
  "99999999-9999-9999-9999-999999999999",
  "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
]);

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(scopedKey(key));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  localStorage.setItem(scopedKey(key), JSON.stringify(value));
}

function normalizeStoredLabel(raw: unknown): GmailLabel | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as {
    id?: unknown;
    name?: unknown;
    type?: unknown;
    color?: unknown;
    labelListVisibility?: unknown;
    messageListVisibility?: unknown;
  };
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  let color: GmailLabelColor | undefined;
  if (value.color && typeof value.color === "object" && "backgroundColor" in value.color) {
    const pair = value.color as GmailLabelColor;
    if (typeof pair.backgroundColor === "string") {
      color = {
        backgroundColor: normalizeLabelColorValue(pair.backgroundColor),
        textColor: typeof pair.textColor === "string" ? pair.textColor : "#ffffff",
      };
    }
  } else if (typeof value.color === "string") {
    color = { backgroundColor: normalizeLabelColorValue(value.color), textColor: "#ffffff" };
  }
  return {
    id: value.id,
    name: value.name,
    type: typeof value.type === "string" ? value.type : "user",
    color,
    ...(value.labelListVisibility === "labelHide" ||
    value.labelListVisibility === "labelShowIfUnread" ||
    value.labelListVisibility === "labelShow"
      ? { labelListVisibility: value.labelListVisibility }
      : {}),
    ...(value.messageListVisibility === "hide" || value.messageListVisibility === "show"
      ? { messageListVisibility: value.messageListVisibility }
      : {}),
  };
}

export function loadGmailLabels(): GmailLabel[] {
  if (localStorage.getItem(scopedKey(GMAIL_LABELS_KEY)) == null) return [];
  const stored = readJSON<unknown[]>(GMAIL_LABELS_KEY, []);
  const labels = stored
    .map(normalizeStoredLabel)
    .filter((label): label is GmailLabel => label !== null && !DUMMY_LABEL_IDS.has(label.id));
  return sortLabels(labels);
}

export function saveGmailLabels(labels: GmailLabel[]) {
  writeJSON(GMAIL_LABELS_KEY, sortLabels(labels));
}

export function loadConversationLabels(): Record<string, string[]> {
  const stored = readJSON<Record<string, string[]>>(CONVERSATION_LABELS_KEY, {});
  if (!stored || typeof stored !== "object") return {};
  const next: Record<string, string[]> = {};
  for (const [id, labels] of Object.entries(stored)) {
    if (DUMMY_THREAD_IDS.has(id) || !Array.isArray(labels)) continue;
    const kept = labels.filter((label) => !DUMMY_LABEL_IDS.has(label));
    if (kept.length) next[id] = kept;
  }
  return next;
}

export function saveConversationLabels(map: Record<string, string[]>) {
  writeJSON(CONVERSATION_LABELS_KEY, map);
}

export function loadLabelHotkeys(): Record<string, ShortcutBinding> {
  const stored = readJSON<Record<string, ShortcutBinding>>(LABEL_HOTKEYS_KEY, {});
  const next: Record<string, ShortcutBinding> = {};
  for (const [id, binding] of Object.entries(stored ?? {})) {
    if (binding?.key) next[id] = { ...binding };
  }
  return next;
}

/** Local cache only. Used when the saved copy came from prefs.json and needs no write back. */
export function cacheLabelHotkeys(hotkeys: Record<string, ShortcutBinding>) {
  writeJSON(LABEL_HOTKEYS_KEY, hotkeys);
}

export function saveLabelHotkeys(hotkeys: Record<string, ShortcutBinding>) {
  writeJSON(LABEL_HOTKEYS_KEY, hotkeys);
  // prefs.json keeps them with every other shortcut.
  saveLabelBindings(hotkeys);
}

export function sortLabels(labels: GmailLabel[]): GmailLabel[] {
  return [...labels].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function newLocalLabelID() {
  return `local-${crypto.randomUUID()}`;
}

export function overlayConversationLabels(conversations: Conversation[]): Conversation[] {
  const map = loadConversationLabels();
  return conversations.map((conversation) => ({
    ...conversation,
    userLabelIDs: map[conversation.id] ?? conversation.userLabelIDs ?? [],
  }));
}

export function labelSwatch(label: GmailLabel): string {
  return label.color?.backgroundColor ?? "var(--text-3)";
}

export function colorsEqual(a?: GmailLabelColor | null, b?: GmailLabelColor | null): boolean {
  return (a?.backgroundColor ?? "").toLowerCase() === (b?.backgroundColor ?? "").toLowerCase();
}

export function mergeRemoteUserLabels(
  local: GmailLabel[],
  remote: GmailLabel[],
  omitIDs?: ReadonlySet<string>,
): { labels: GmailLabel[]; renamedIDs: Record<string, string> } {
  const renamedIDs: Record<string, string> = {};
  const remoteVisible = omitIDs?.size ? remote.filter((label) => !omitIDs.has(label.id)) : remote;
  const remoteByName = new Map(remoteVisible.map((label) => [label.name.toLowerCase(), label]));
  const remoteIDs = new Set(remoteVisible.map((label) => label.id));
  const kept: GmailLabel[] = [];
  for (const label of local) {
    if (omitIDs?.has(label.id)) continue;
    const match = remoteByName.get(label.name.toLowerCase());
    if (match) {
      if (label.id !== match.id) renamedIDs[label.id] = match.id;
      continue;
    }
    if (remoteIDs.has(label.id)) continue;
    // Gmail minted this id. Missing from the catalog means it was deleted.
    // Device-only ids (local-…) stay until this window deletes them.
    if (label.id.startsWith("Label_")) continue;
    kept.push(label);
  }
  const merged = remoteVisible.map((label) => {
    const prior = local.find(
      (item) => item.id === label.id || item.name.toLowerCase() === label.name.toLowerCase(),
    );
    // Gmail's color (including "no color") is the truth for Gmail labels: an
    // external clear/recolor must not be masked by the cached copy. Only a
    // device-only label being adopted keeps its local color until it syncs.
    if (!label.color && prior?.color && prior.id.startsWith("local-")) {
      return { ...label, color: prior.color };
    }
    return label;
  });
  return { labels: sortLabels([...merged, ...kept]), renamedIDs };
}

export function remapLabelIDs(ids: string[] | undefined, renamedIDs: Record<string, string>): string[] {
  if (!ids?.length) return [];
  if (Object.keys(renamedIDs).length === 0) return [...ids];
  return [...new Set(ids.map((id) => renamedIDs[id] ?? id))];
}

export function remapStoredConversationLabels(renamedIDs: Record<string, string>) {
  if (Object.keys(renamedIDs).length === 0) return;
  const map = loadConversationLabels();
  const next: Record<string, string[]> = {};
  for (const [conversationID, ids] of Object.entries(map)) {
    const remapped = remapLabelIDs(ids, renamedIDs);
    if (remapped.length) next[conversationID] = remapped;
  }
  saveConversationLabels(next);
}

export function gmailLabelCatalogsEqual(a: GmailLabel[], b: GmailLabel[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((label, index) => {
    const other = b[index];
    return (
      Boolean(other) &&
      label.id === other.id &&
      label.name === other.name &&
      colorsEqual(label.color, other.color) &&
      (label.color?.textColor ?? "").toLowerCase() === (other.color?.textColor ?? "").toLowerCase() &&
      (label.labelListVisibility ?? "labelShow") === (other.labelListVisibility ?? "labelShow") &&
      (label.messageListVisibility ?? "show") === (other.messageListVisibility ?? "show")
    );
  });
}

export function findLabelHotkeyID(
  hotkeys: Record<string, ShortcutBinding>,
  binding: ShortcutBinding,
): string | null {
  for (const [id, stored] of Object.entries(hotkeys)) {
    if (bindingsEqual(stored, binding)) return id;
  }
  return null;
}
