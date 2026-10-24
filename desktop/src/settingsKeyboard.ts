export type SettingsNavRequest = "nav" | "enter";

const OVERLAY =
  ".settings-overlay, .settings-modal, .command-palette, .command-palette-root, .keyboard-help, .keyboard-help-root, .go-hint";

let savedReturn: HTMLElement | null = null;
let pendingNav: SettingsNavRequest | null = null;
const navListeners = new Set<() => void>();

export function usableSettingsReturn(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  if (!target.isConnected) return null;
  if (target === document.body || target === document.documentElement) return null;
  if (target.closest(OVERLAY)) return null;
  return target;
}

/** Remember the control that should focus again when Settings closes. */
export function rememberSettingsReturn(target: EventTarget | null) {
  const next = usableSettingsReturn(target);
  if (next) savedReturn = next;
}

/**
 * Resolve the opener. A focused control outside Settings wins. Otherwise keep
 * the control remembered before a palette, cheat sheet, or go-to hint closed.
 * Strict Mode remounts the dialog, so this does not forget the opener.
 */
export function resolveSettingsReturn(active: EventTarget | null): HTMLElement | null {
  const fromActive = usableSettingsReturn(active);
  if (fromActive) savedReturn = fromActive;
  return savedReturn?.isConnected ? savedReturn : null;
}

export function clearSettingsReturn() {
  savedReturn = null;
}

export function requestSettingsNav(kind: SettingsNavRequest) {
  pendingNav = kind;
  for (const listener of navListeners) listener();
}

export function peekSettingsNav(): SettingsNavRequest | null {
  return pendingNav;
}

export function consumeSettingsNav(): SettingsNavRequest | null {
  const kind = pendingNav;
  pendingNav = null;
  return kind;
}

export function clearSettingsNav() {
  pendingNav = null;
}

export function subscribeSettingsNav(listener: () => void) {
  navListeners.add(listener);
  return () => {
    navListeners.delete(listener);
  };
}

export type SettingsEscapeAction = "ignore" | "clear-query" | "back-to-filter" | "close";

/** ⎋ backs out one level: a nested editor, the open section, a filter query, then the modal. */
export function settingsEscapeAction(input: {
  query: string;
  inPane: boolean;
  nested: boolean;
}): SettingsEscapeAction {
  if (input.nested) return "ignore";
  if (input.inPane) return "back-to-filter";
  if (input.query.trim()) return "clear-query";
  return "close";
}

/** Every word must appear in the section name or its keywords. */
export function settingsQueryMatches(query: string, label: string, keywords = ""): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${label} ${keywords}`.toLowerCase();
  return q.split(/\s+/).every((part) => hay.includes(part));
}
