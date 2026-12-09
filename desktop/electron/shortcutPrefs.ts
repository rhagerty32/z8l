import fs from "node:fs";
import { writeFileAtomic } from "./atomicFile.js";

/** One chord. Mirrors ShortcutBinding in the renderer. An empty key means unbound. */
export type StoredBinding = {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
};

/**
 * What prefs.json keeps under `shortcuts`. Only actions the user changed are stored, so a
 * new action added later still gets its default. `labels` holds the per-label hotkeys.
 */
export type ShortcutPrefs = {
  version: 1;
  bindings: Record<string, StoredBinding>;
  labels: Record<string, StoredBinding>;
};

export const EMPTY_SHORTCUT_PREFS: ShortcutPrefs = { version: 1, bindings: {}, labels: {} };

function sanitizeBinding(value: unknown): StoredBinding | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.key !== "string" || raw.key.length > 24) return null;
  const out: StoredBinding = { key: raw.key };
  if (raw.meta === true) out.meta = true;
  if (raw.ctrl === true) out.ctrl = true;
  if (raw.shift === true) out.shift = true;
  if (raw.alt === true) out.alt = true;
  return out;
}

function sanitizeRecord(value: unknown): Record<string, StoredBinding> {
  const out: Record<string, StoredBinding> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (id.length === 0 || id.length > 200 || id === "__proto__") continue;
    const binding = sanitizeBinding(entry);
    if (binding) out[id] = binding;
  }
  return out;
}

/** Accept whatever is on disk or comes over IPC, and return only well-formed bindings. */
export function sanitizeShortcutPrefs(value: unknown): ShortcutPrefs {
  if (!value || typeof value !== "object") return { version: 1, bindings: {}, labels: {} };
  const raw = value as Record<string, unknown>;
  return { version: 1, bindings: sanitizeRecord(raw.bindings), labels: sanitizeRecord(raw.labels) };
}

function readRawPrefs(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** True when prefs.json has a `shortcuts` entry at all, even an empty one. */
export function hasShortcutPrefs(file: string): boolean {
  return "shortcuts" in readRawPrefs(file);
}

export function readShortcutPrefs(file: string): ShortcutPrefs {
  return sanitizeShortcutPrefs(readRawPrefs(file).shortcuts);
}

/** Write `shortcuts` into prefs.json and leave every other key alone. */
export function writeShortcutPrefs(file: string, shortcuts: unknown): ShortcutPrefs {
  const clean = sanitizeShortcutPrefs(shortcuts);
  const next = { ...readRawPrefs(file), shortcuts: clean };
  writeFileAtomic(file, JSON.stringify(next, null, 2));
  return clean;
}

const ACCELERATOR_KEYS: Record<string, string> = {
  enter: "Return",
  escape: "Escape",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  backspace: "Backspace",
  delete: "Delete",
  tab: "Tab",
  space: "Space",
  " ": "Space",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  "+": "Plus",
};

/**
 * Electron accelerator text for a binding, or null when the key has no accelerator form
 * (unbound, or a key Electron cannot show). Menu items use it for display only.
 */
export function toAccelerator(binding: StoredBinding | null | undefined): string | null {
  if (!binding || !binding.key) return null;
  const lower = binding.key.toLowerCase();
  let key = ACCELERATOR_KEYS[lower];
  if (!key) {
    if (/^f([1-9]|1\d|2[0-4])$/.test(lower)) key = lower.toUpperCase();
    else if (binding.key.length === 1) key = binding.key.toUpperCase();
  }
  if (!key) return null;
  const parts: string[] = [];
  if (binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  if (binding.meta) parts.push("Cmd");
  parts.push(key);
  return parts.join("+");
}

/** One app-menu row. The renderer builds these from its keymap and sends the whole list. */
export type MenuShortcutItem = {
  group: string;
  id: string;
  label: string;
  binding: StoredBinding | null;
  checked?: boolean;
};

export function sanitizeMenuItems(value: unknown): MenuShortcutItem[] {
  if (!Array.isArray(value)) return [];
  const out: MenuShortcutItem[] = [];
  for (const entry of value.slice(0, 200)) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (typeof raw.group !== "string" || typeof raw.id !== "string" || typeof raw.label !== "string") continue;
    if (!raw.group || raw.group.length > 40 || !raw.id || raw.id.length > 80 || !raw.label || raw.label.length > 80) continue;
    out.push({
      group: raw.group,
      id: raw.id,
      label: raw.label,
      binding: sanitizeBinding(raw.binding),
      ...(typeof raw.checked === "boolean" ? { checked: raw.checked } : {}),
    });
  }
  return out;
}

export type MenuGroup = {
  label: string;
  items: { id: string; label: string; accelerator: string | null; hint: string | null; checked?: boolean }[];
};

const GLYPH_KEYS: Record<string, string> = {
  enter: "↵",
  escape: "⎋",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  backspace: "⌫",
  delete: "⌦",
  tab: "⇥",
  space: "Space",
  " ": "Space",
};

/** Mac-style chord text such as `⇧3` or `⌘N`, for rows that cannot carry a real accelerator. */
export function chordHint(binding: StoredBinding | null | undefined): string | null {
  if (!binding || !binding.key) return null;
  const lower = binding.key.toLowerCase();
  const key = GLYPH_KEYS[lower] ?? (binding.key.length === 1 ? binding.key.toUpperCase() : /^f\d{1,2}$/.test(lower) ? lower.toUpperCase() : null);
  if (!key) return null;
  return `${binding.ctrl ? "⌃" : ""}${binding.alt ? "⌥" : ""}${binding.shift ? "⇧" : ""}${binding.meta ? "⌘" : ""}${key}`;
}

/**
 * macOS cannot show an accelerator without also registering it: `registerAccelerator: false` only
 * works on Windows and Linux. A bare letter registered as a menu key equivalent is matched by
 * AppKit on every keystroke, even with a text field focused, so the menu title flashes while you
 * type and the key can be taken from the field. So on macOS only chords that include ⌘ or ⌃, or a
 * function key, become real accelerators. Every other binding is shown as text in the label.
 */
export function menuAccelerator(
  binding: StoredBinding | null | undefined,
  platform: NodeJS.Platform = process.platform,
): { accelerator: string | null; hint: string | null } {
  const accelerator = toAccelerator(binding);
  if (!accelerator || !binding) return { accelerator: null, hint: null };
  if (platform !== "darwin") return { accelerator, hint: null };
  const safe = binding.meta === true || binding.ctrl === true || /^f([1-9]|1\d|2[0-4])$/i.test(binding.key);
  return safe ? { accelerator, hint: null } : { accelerator: null, hint: chordHint(binding) };
}

/** Group items by menu name, keeping the order they arrived in. */
export function groupMenuItems(items: MenuShortcutItem[], platform: NodeJS.Platform = process.platform): MenuGroup[] {
  const groups: MenuGroup[] = [];
  for (const item of items) {
    let group = groups.find((entry) => entry.label === item.group);
    if (!group) {
      group = { label: item.group, items: [] };
      groups.push(group);
    }
    const { accelerator, hint } = menuAccelerator(item.binding, platform);
    group.items.push({
      id: item.id,
      label: item.label,
      accelerator,
      hint,
      ...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
    });
  }
  return groups;
}
