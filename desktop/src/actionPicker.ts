import { parseNaturalWhen } from "./naturalWhen.ts";
import { isSystemLabelName } from "./todo.ts";

export type PickerMode = "label" | "single";

export type PickerOptionKind = "option" | "create" | "typed" | "wake";

export type PickerOption = {
  id: string;
  label: string;
  hint?: string;
  kind: PickerOptionKind;
  checked?: boolean;
};

export type PickerKey =
  | "move-next"
  | "move-prev"
  | "home"
  | "end"
  | "apply"
  | "toggle"
  | "close";

type KeyMods = {
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
};

function bare(mods: KeyMods): boolean {
  return !mods.meta && !mods.ctrl && !mods.alt;
}

/** What a key does inside an open picker. Null lets the filter keep the character. */
export function pickerKeyAction(
  key: string,
  mods: KeyMods,
  ctx: { query: string; mode: PickerMode; activeKind: PickerOptionKind | null },
): PickerKey | null {
  if (mods.meta || mods.ctrl || mods.alt) return null;
  if (key === "Escape") return "close";
  if (key === "Enter" && !mods.shift) return "apply";
  if (key === "ArrowDown") return "move-next";
  if (key === "ArrowUp") return "move-prev";
  if (key === "Home") return "home";
  if (key === "End") return "end";
  if (bare(mods) && !mods.shift && ctx.query.trim() === "") {
    if (key === "j") return "move-next";
    if (key === "k") return "move-prev";
  }
  if (ctx.mode === "label" && ctx.activeKind === "option") {
    if (key === " " || key === "Spacebar") return "toggle";
    if ((key === "x" || key === "X") && ctx.query.trim() === "") return "toggle";
  }
  return null;
}

export function stepPickerIndex(length: number, index: number, delta: 1 | -1): number {
  if (length <= 0) return 0;
  const current = index < 0 ? (delta > 0 ? -1 : 0) : index;
  return (current + delta + length) % length;
}

export function sameLabelSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export function labelDelta(original: readonly string[], next: readonly string[]): { add: string[]; remove: string[] } {
  const nextSet = new Set(next);
  const originalSet = new Set(original);
  return {
    add: next.filter((id) => !originalSet.has(id)),
    remove: original.filter((id) => !nextSet.has(id)),
  };
}

function includesQuery(label: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return label.toLowerCase().includes(needle);
}

export function labelPickerOptions(
  labels: readonly { id: string; name: string }[],
  selected: ReadonlySet<string>,
  query: string,
): PickerOption[] {
  const rows: PickerOption[] = labels
    .filter((label) => !isSystemLabelName(label.name) && includesQuery(label.name, query))
    .map((label) => ({
      id: label.id,
      label: label.name,
      kind: "option" as const,
      checked: selected.has(label.id),
    }));
  const typed = query.trim();
  const exact = labels.some((label) => label.name.toLowerCase() === typed.toLowerCase());
  if (typed && rows.length === 0 && !exact && !isSystemLabelName(typed)) {
    rows.push({ id: "create", label: `Create “${typed}”`, kind: "create" });
  }
  return rows;
}

export function snoozePickerOptions(
  presets: readonly { id: string; label: string; hint: string }[],
  query: string,
  now: Date,
  snoozed: boolean,
): PickerOption[] {
  const rows: PickerOption[] = [];
  const needle = query.trim().toLowerCase();
  if (snoozed && (!needle || "wake now".includes(needle))) {
    rows.push({ id: "wake", label: "Wake now", kind: "wake" });
  }
  const parsed = needle ? parseNaturalWhen(query, now) : null;
  if (parsed && parsed.at.getTime() > now.getTime()) {
    rows.push({ id: "typed", label: parsed.label, hint: formatHint(parsed.at), kind: "typed" });
  }
  for (const preset of presets) {
    if (!includesQuery(preset.label, query)) continue;
    rows.push({ id: preset.id, label: preset.label, hint: preset.hint, kind: "option" });
  }
  return rows;
}

export function movePickerOptions(
  folders: readonly { id: string; label: string }[],
  current: string | null,
  query: string,
): PickerOption[] {
  return folders
    .filter((folder) => includesQuery(folder.label, query))
    .map((folder) => ({
      id: folder.id,
      label: folder.label,
      hint: folder.id === current ? "Here" : undefined,
      kind: "option" as const,
      checked: folder.id === current,
    }));
}

function formatHint(date: Date): string {
  return date.toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
