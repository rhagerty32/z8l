type MenuMods = {
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
};

function chord(mods?: MenuMods): boolean {
  return Boolean(mods?.meta || mods?.ctrl || mods?.alt || mods?.shift);
}

/**
 * J and K move, matching the sidebar and the thread list.
 * Arrows do the same. A chord is left for the shortcut that owns it.
 */
export function menuMoveDelta(key: string, mods?: MenuMods): 1 | -1 | null {
  if (chord(mods)) return null;
  if (key === "ArrowDown" || key === "j" || key === "J") return 1;
  if (key === "ArrowUp" || key === "k" || key === "K") return -1;
  return null;
}

/** A typeahead letter. J and K stay reserved for movement. */
export function menuTypeaheadKey(key: string, mods?: MenuMods): string | null {
  if (chord(mods)) return null;
  if (key.length !== 1 || !/[a-z0-9]/i.test(key)) return null;
  const letter = key.toLowerCase();
  if (letter === "j" || letter === "k") return null;
  return letter;
}

/** Unchorded single key advertised on a row as `data-menu-hotkey`. */
export function menuHotkeyKey(key: string, mods?: MenuMods): string | null {
  if (chord(mods)) return null;
  if (key.length !== 1) return null;
  return key;
}

export function menuItemForHotkey<T extends { dataset: { menuHotkey?: string } }>(
  items: readonly T[],
  key: string,
  mods?: MenuMods,
): T | null {
  const hotkey = menuHotkeyKey(key, mods);
  if (!hotkey) return null;
  return items.find((item) => item.dataset.menuHotkey === hotkey) ?? null;
}

/** Jump to the next menu row whose label starts with the typed buffer. */

export function menuTypeaheadIndex(labels: readonly string[], current: number, buffer: string): number {
  const needle = buffer.trim().toLowerCase();
  if (!needle || labels.length === 0) return -1;
  const start = current < 0 ? 0 : current;
  for (let step = 1; step <= labels.length; step += 1) {
    const index = (start + step) % labels.length;
    if (labels[index].trim().toLowerCase().startsWith(needle)) return index;
  }
  return -1;
}
