import {
  bindingsEqual,
  eventMatchesBinding,
  firesWhileTyping,
  getBinding,
  isRecordingShortcut,
  isTypingTarget,
  MENU_ACTION_FLAG,
  normalizeShortcutKey,
  type ShortcutBinding,
  type ShortcutId,
} from "./shortcuts.ts";

/**
 * Menus, pickers, lists, the sidebar, the inspector and Settings each read their own arrows, Enter, and Escape.
 * Those widgets are written against plain key names. This router sits in front of them and translates the keymap
 * into those names, so rebinding "Move down" or "Next section" changes what every one of them does.
 * With the default keymap it changes nothing: every event passes through untouched.
 */
export type RouterSurface = "go" | "resize" | "sidebar" | "inspector" | "settings" | "menu" | "list";

/**
 * One keymap action and the plain key name the widgets understand for it.
 * `alias` is the key the widgets historically also took for the same job, such as J for ↓. It is routed too,
 * so the widgets only ever see `key`.
 */
type RouteEntry = { id: ShortcutId; key: string; alias?: string };

const MOVE: RouteEntry[] = [
  { id: "menuNext", key: "ArrowDown" },
  { id: "menuPrevious", key: "ArrowUp" },
  { id: "menuFirst", key: "Home" },
  { id: "menuLast", key: "End" },
];

const MENU_ENTRIES: RouteEntry[] = [
  ...MOVE,
  { id: "menuLeft", key: "ArrowLeft" },
  { id: "menuRight", key: "ArrowRight" },
  { id: "menuConfirm", key: "Enter" },
  { id: "menuClose", key: "Escape" },
  { id: "menuToggle", key: " " },
  { id: "menuPageDown", key: "PageDown" },
  { id: "menuPageUp", key: "PageUp" },
  { id: "menuDelete", key: "Backspace" },
  { id: "menuDeleteAlt", key: "Delete" },
  { id: "menuNextAlt", key: "ArrowDown", alias: "j" },
  { id: "menuPreviousAlt", key: "ArrowUp", alias: "k" },
  { id: "menuToggleAlt", key: " ", alias: "x" },
];

export const ROUTES: Record<RouterSurface, RouteEntry[]> = {
  menu: MENU_ENTRIES,
  go: [
    { id: "menuNext", key: "ArrowDown" },
    { id: "menuPrevious", key: "ArrowUp" },
    { id: "menuFirst", key: "Home" },
    { id: "menuLast", key: "End" },
    { id: "menuConfirm", key: "Enter" },
    { id: "menuClose", key: "Escape" },
  ],
  resize: [
    { id: "menuLeft", key: "ArrowLeft" },
    { id: "menuRight", key: "ArrowRight" },
    { id: "menuPrevious", key: "ArrowUp" },
    { id: "menuNext", key: "ArrowDown" },
    { id: "menuFirst", key: "Home" },
    { id: "menuLast", key: "End" },
  ],
  sidebar: [
    { id: "sidebarNext", key: "ArrowDown" },
    { id: "sidebarPrevious", key: "ArrowUp" },
    { id: "sidebarOpen", key: "Enter" },
    { id: "sidebarCollapse", key: "ArrowLeft" },
    { id: "sidebarExpand", key: "ArrowRight" },
    { id: "nextConversation", key: "ArrowDown", alias: "j" },
    { id: "previousConversation", key: "ArrowUp", alias: "k" },
    { id: "menuClose", key: "Escape" },
    { id: "menuFirst", key: "Home" },
    { id: "menuLast", key: "End" },
    { id: "menuToggle", key: " " },
  ],
  inspector: [
    { id: "inspectorNext", key: "ArrowDown" },
    { id: "inspectorPrevious", key: "ArrowUp" },
    { id: "inspectorOpen", key: "Enter" },
    { id: "nextConversation", key: "ArrowDown", alias: "j" },
    { id: "previousConversation", key: "ArrowUp", alias: "k" },
    { id: "menuToggle", key: " " },
    { id: "menuClose", key: "Escape" },
  ],
  settings: [
    { id: "settingsNextSection", key: "ArrowDown" },
    { id: "settingsPreviousSection", key: "ArrowUp" },
    { id: "settingsOpenSection", key: "ArrowRight" },
    { id: "settingsBackToSections", key: "ArrowLeft" },
    { id: "menuFirst", key: "Home" },
    { id: "menuLast", key: "End" },
    { id: "menuToggle", key: " " },
    { id: "menuConfirm", key: "Enter" },
    { id: "menuDelete", key: "Backspace" },
    { id: "menuDeleteAlt", key: "Delete" },
    { id: "menuNextAlt", key: "ArrowDown", alias: "j" },
    { id: "menuPreviousAlt", key: "ArrowUp", alias: "k" },
  ],
  list: [
    { id: "menuNext", key: "ArrowDown" },
    { id: "menuPrevious", key: "ArrowUp" },
    { id: "openThread", key: "Enter" },
  ],
};

export const ROUTER_SURFACE_SELECTORS: [RouterSurface, string][] = [
  ["go", ".go-hint"],
  ["settings", ".settings-modal"],
  ["sidebar", ".sidebar-nav-shell"],
  ["inspector", "[role='complementary'][aria-label='Inspector']"],
  ["resize", "[role='separator']"],
  [
    "menu",
    "[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker], .keyboard-help, .command-palette, .person-popover, .slack-send, .attach-preview-overlay, [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']",
  ],
  ["list", ".list-pane"],
];

/** Pop-ups that hang off the draft while focus stays in the editor. */
const EDITOR_POPUPS = ".slash-menu, .recipient-typeahead, .composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .composer-link-popover, .reply-mode-popover";

export type RouteInput = {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  typing: boolean;
};

export type RoutePlan = { kind: "pass" } | { kind: "suppress" } | { kind: "remap"; key: string };

function natural(key: string): ShortcutBinding {
  return { key: normalizeShortcutKey(key) };
}

function isBarePrintable(binding: ShortcutBinding): boolean {
  return !firesWhileTyping(binding);
}

/**
 * Decide what to do with one keydown on one surface. Pure, so the table above can be tested without a DOM.
 * `bindingOf` defaults to the live keymap.
 */
export function planKeyRoute(
  surface: RouterSurface,
  input: RouteInput,
  matches: (binding: ShortcutBinding) => boolean,
  bindingOf: (id: ShortcutId) => ShortcutBinding = getBinding,
): RoutePlan {
  const entries = ROUTES[surface];
  const matched = entries.find((entry) => {
    const binding = bindingOf(entry.id);
    if (!binding.key || !matches(binding)) return false;
    // A single letter is a character while a text field has focus. It never routes.
    if (input.typing && isBarePrintable(binding)) return false;
    return true;
  });
  if (matched) {
    // The widget already listens for this very key, and it is the key bound to the action: nothing to do.
    if (!matched.alias && bindingsEqual(bindingOf(matched.id), natural(matched.key))) return { kind: "pass" };
    return { kind: "remap", key: matched.key };
  }
  // Not a bound chord. If it is a plain key the widgets listen for, and no action on this surface is bound to
  // that plain key any more, keep the widgets from reacting to it. Typing into a field still works.
  const plain = !input.meta && !input.ctrl && !input.alt && !input.shift;
  if (!plain) return { kind: "pass" };
  const key = normalizeShortcutKey(input.key);
  const claimants = entries.filter(
    (entry) => normalizeShortcutKey(entry.key) === key || (entry.alias !== undefined && normalizeShortcutKey(entry.alias) === key),
  );
  if (claimants.length === 0) return { kind: "pass" };
  const stillBound = entries.some((entry) => bindingsEqual(bindingOf(entry.id), natural(key)));
  if (stillBound) return { kind: "pass" };
  return { kind: "suppress" };
}

export function surfaceForTarget(target: EventTarget | null): RouterSurface | null {
  if (!(target instanceof Element)) return null;
  // The go-to chooser owns its list. An inner listbox or dialog role must not be
  // classified as a generic menu, or G then J/X would remap to arrows/space.
  if (target.closest(".go-hint")) return "go";
  // Closed Settings keep-alive is still in the tree; it must not own keys.
  if (target.closest(".settings-keepalive")) return null;
  // The innermost surface wins: a menu inside the Settings window is a menu, not Settings.
  let best: { surface: RouterSurface; el: Element } | null = null;
  for (const [surface, selector] of ROUTER_SURFACE_SELECTORS) {
    const el = target.closest(selector);
    if (!el) continue;
    if (!best || (best.el !== el && best.el.contains(el))) best = { surface, el };
  }
  if (best) return best.surface;
  if (target.closest(".composer-wrap, .compose-new") && document.querySelector(EDITOR_POPUPS)) return "menu";
  return null;
}

const ROUTED_FLAG = "z8lRouted";

function onKeyDown(event: KeyboardEvent) {
  const flags = event as unknown as Record<string, unknown>;
  if (flags[ROUTED_FLAG] || flags[MENU_ACTION_FLAG] !== undefined) return;
  if (event.isComposing || event.key === "Process" || isRecordingShortcut()) return;
  const surface = surfaceForTarget(event.target);
  if (!surface) return;
  const plan = planKeyRoute(
    surface,
    {
      key: event.key,
      meta: event.metaKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
      typing: isTypingTarget(event.target),
    },
    (binding) => eventMatchesBinding(event, binding),
  );
  if (plan.kind === "pass") return;
  event.stopImmediatePropagation();
  if (plan.kind === "suppress") return;
  event.preventDefault();
  const routed = new KeyboardEvent("keydown", {
    key: plan.key,
    bubbles: true,
    cancelable: true,
    composed: true,
    repeat: event.repeat,
  });
  Object.defineProperty(routed, ROUTED_FLAG, { value: true });
  (event.target as Element).dispatchEvent(routed);
}

let installed = false;

/** Install once, in the capture phase, ahead of every other keydown handler. */
export function installKeyRouter() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("keydown", onKeyDown, true);
}

// Registered the moment this module loads, so it runs ahead of every other capture-phase keydown listener.
installKeyRouter();
