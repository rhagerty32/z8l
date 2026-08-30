import { useSyncExternalStore } from "react";

export type ShortcutId =
  | "send"
  | "newLine"
  | "newMessage"
  | "focusSearch"
  | "focusReply"
  | "archive"
  | "nextConversation"
  | "previousConversation"
  | "cancel"
  | "openSettings"
  | "toggleSidebar"
  | "navUnread"
  | "navPrimary"
  | "navSocial"
  | "navPromotions"
  | "navUpdates"
  | "navForums"
  | "navDrafts"
  | "navSpam"
  | "navTrash";

export type ShortcutBinding = {
  key: string;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
};

export type ShortcutDefinition = {
  id: ShortcutId;
  label: string;
  description: string;
  default: ShortcutBinding;
};

export const SHORTCUTS: ShortcutDefinition[] = [
  {
    id: "send",
    label: "Send message",
    description: "Send the draft in the composer",
    default: { key: "enter", meta: true },
  },
  {
    id: "newLine",
    label: "New line",
    description: "Insert a line break in the composer",
    default: { key: "enter" },
  },
  {
    id: "newMessage",
    label: "New message",
    description: "Start composing a new message",
    default: { key: "n", meta: true },
  },
  {
    id: "focusSearch",
    label: "Search",
    description: "Focus the conversation search field",
    default: { key: "k", meta: true },
  },
  {
    id: "focusReply",
    label: "Reply",
    description: "Focus the reply composer",
    default: { key: "r" },
  },
  {
    id: "archive",
    label: "Archive",
    description: "Archive the selected conversation",
    default: { key: "e" },
  },
  {
    id: "nextConversation",
    label: "Next conversation",
    description: "Select the next conversation in the list",
    default: { key: "j" },
  },
  {
    id: "previousConversation",
    label: "Previous conversation",
    description: "Select the previous conversation in the list",
    default: { key: "k" },
  },
  {
    id: "cancel",
    label: "Cancel",
    description: "Cancel compose or blur the focused field",
    default: { key: "escape" },
  },
  {
    id: "openSettings",
    label: "Settings",
    description: "Open settings",
    default: { key: ",", meta: true },
  },
  {
    id: "toggleSidebar",
    label: "Toggle sidebar",
    description: "Collapse or expand the mail sidebar",
    default: { key: "[", meta: true },
  },
  {
    id: "navUnread",
    label: "Unread",
    description: "Open the unread mailbox",
    default: { key: "1", meta: true },
  },
  {
    id: "navPrimary",
    label: "Primary",
    description: "Open the primary inbox",
    default: { key: "2", meta: true },
  },
  {
    id: "navSocial",
    label: "Social",
    description: "Open the social inbox",
    default: { key: "3", meta: true },
  },
  {
    id: "navPromotions",
    label: "Promotions",
    description: "Open the promotions inbox",
    default: { key: "4", meta: true },
  },
  {
    id: "navUpdates",
    label: "Updates",
    description: "Open the updates inbox",
    default: { key: "5", meta: true },
  },
  {
    id: "navForums",
    label: "Forums",
    description: "Open the forums inbox",
    default: { key: "6", meta: true },
  },
  {
    id: "navDrafts",
    label: "Drafts",
    description: "Open drafts",
    default: { key: "7", meta: true },
  },
  {
    id: "navSpam",
    label: "Spam",
    description: "Open spam",
    default: { key: "8", meta: true },
  },
  {
    id: "navTrash",
    label: "Trash",
    description: "Open trash",
    default: { key: "9", meta: true },
  },
];

const STORAGE_KEY = "z8l-shortcuts";
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function defaultBindings(): Record<ShortcutId, ShortcutBinding> {
  return Object.fromEntries(SHORTCUTS.map((s) => [s.id, { ...s.default }])) as Record<
    ShortcutId,
    ShortcutBinding
  >;
}

let bindings: Record<ShortcutId, ShortcutBinding> = loadBindings();
let recordingShortcut: ShortcutId | null = null;

function loadBindings(): Record<ShortcutId, ShortcutBinding> {
  const defaults = defaultBindings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutId, ShortcutBinding>>;
    const next = { ...defaults };
    for (const def of SHORTCUTS) {
      const stored = parsed[def.id];
      if (stored?.key) next[def.id] = { ...stored };
    }
    return next;
  } catch {
    return defaults;
  }
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
}

export function subscribeShortcuts(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getBindings() {
  return bindings;
}

export function getBinding(id: ShortcutId): ShortcutBinding {
  return bindings[id];
}

export function isRecordingShortcut() {
  return recordingShortcut !== null;
}

export function setShortcutRecording(id: ShortcutId | null) {
  recordingShortcut = id;
}

export function useShortcutBindings() {
  return useSyncExternalStore(subscribeShortcuts, getBindings, getBindings);
}

export function setBinding(id: ShortcutId, binding: ShortcutBinding) {
  bindings = { ...bindings, [id]: binding };
  persist();
  emit();
}

export function resetBindings() {
  bindings = defaultBindings();
  persist();
  emit();
}

export function resetBinding(id: ShortcutId) {
  const def = SHORTCUTS.find((s) => s.id === id);
  if (!def) return;
  bindings = { ...bindings, [id]: { ...def.default } };
  persist();
  emit();
}

export function findShortcutConflict(
  id: ShortcutId,
  binding: ShortcutBinding,
): ShortcutDefinition | null {
  for (const def of SHORTCUTS) {
    if (def.id === id) continue;
    if (bindingsEqual(bindings[def.id], binding)) return def;
  }
  return null;
}

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key.toLowerCase();
}

export function bindingFromEvent(e: KeyboardEvent): ShortcutBinding | null {
  const key = normalizeKey(e.key);
  if (key === "shift" || key === "control" || key === "alt" || key === "meta") return null;
  const meta = e.metaKey || e.ctrlKey;
  return {
    key,
    meta: meta || undefined,
    shift: e.shiftKey || undefined,
    alt: e.altKey || undefined,
  };
}

export function eventMatchesBinding(e: KeyboardEvent, binding: ShortcutBinding): boolean {
  const key = normalizeKey(e.key);
  if (key !== binding.key) return false;

  const wantsMeta = binding.meta ?? false;
  const wantsShift = binding.shift ?? false;
  const wantsAlt = binding.alt ?? false;
  const hasMeta = e.metaKey || e.ctrlKey;
  const hasShift = e.shiftKey;
  const hasAlt = e.altKey;

  if (wantsMeta !== hasMeta) return false;
  if (wantsShift !== hasShift) return false;
  if (wantsAlt !== hasAlt) return false;
  return true;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;

  if (target.isContentEditable) return true;

  const editable = target.closest<HTMLElement>("[contenteditable]:not([contenteditable='false'])");
  if (editable?.isContentEditable) return true;

  if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;

  if (target.tagName === "INPUT") {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !["button", "checkbox", "file", "hidden", "radio", "submit"].includes(type);
  }

  return false;
}

export function eventMatchesShortcut(
  e: KeyboardEvent | { nativeEvent: KeyboardEvent },
  id: ShortcutId,
): boolean {
  const event = "nativeEvent" in e ? e.nativeEvent : e;
  return eventMatchesBinding(event, bindings[id]);
}

function bindingsEqual(a: ShortcutBinding, b: ShortcutBinding): boolean {
  return (
    a.key === b.key &&
    Boolean(a.meta) === Boolean(b.meta) &&
    Boolean(a.shift) === Boolean(b.shift) &&
    Boolean(a.alt) === Boolean(b.alt)
  );
}

const KEY_LABELS: Record<string, string> = {
  enter: "↵",
  escape: "Esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  backspace: "⌫",
  delete: "Del",
  tab: "Tab",
  space: "Space",
  ",": ",",
  "[": "[",
};

function formatKey(key: string): string {
  return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

export function formatShortcut(binding: ShortcutBinding): string {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
  const parts: string[] = [];
  if (binding.meta) parts.push(mac ? "⌘" : "Ctrl");
  if (binding.alt) parts.push(mac ? "⌥" : "Alt");
  if (binding.shift) parts.push(mac ? "⇧" : "Shift");
  parts.push(formatKey(binding.key));
  return parts.join(mac ? "" : "+");
}

export function formatShortcutLabel(binding: ShortcutBinding): string {
  return formatShortcut(binding);
}

export function shortcutKeyParts(binding: ShortcutBinding): string[] {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
  const parts: string[] = [];
  if (binding.meta) parts.push(mac ? "⌘" : "Ctrl");
  if (binding.alt) parts.push(mac ? "⌥" : "Alt");
  if (binding.shift) parts.push(mac ? "⇧" : "Shift");
  parts.push(formatKey(binding.key));
  return parts;
}
