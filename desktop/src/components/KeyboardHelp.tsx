import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppPrefs } from "../appPrefs";
import { goAction, goSequenceParts, goTargetForShortcut, goTargetLabel, visibleGoTargets, type GoContext } from "../goTo";
import { shortcutNavLabel } from "../inboxSort";
import { stepPersonItem } from "../personPopoverNav";
import {
  SHORTCUT_SECTIONS,
  SHORTCUTS,
  eventMatchesShortcut,
  formatShortcutLabel,
  getBinding,
  isTypingTarget,
  queueShortcutSettingsFocus,
  useShortcutBindings,
  type ShortcutBinding,
  type ShortcutId,
} from "../shortcuts";
import { actions } from "../store";
import { Icon } from "../icons";
import { EmptyState, SurfaceHint } from "./EmptyState";
import { ShortcutAlternates, ShortcutKeys } from "./ShortcutHint";

const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const J_BINDING: ShortcutBinding = { key: "j" };
const K_BINDING: ShortcutBinding = { key: "k" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const SETTINGS_BINDING: ShortcutBinding = { key: ",", meta: true };
const RETURN_CLASS = "keyboard-help-return";

type HelpRow = { id: string; label: string; shortcutId: ShortcutId | null; sequenceKey: string | null };
type HelpSection = { id: string; title: string; rows: HelpRow[] };

type KeyboardHelpController = {
  close: () => void;
  dismiss: () => void;
  move: (key: string) => void;
  activate: () => void;
  tab: (shift: boolean) => void;
};

let keyboardHelpController: KeyboardHelpController | null = null;
const KEYBOARD_HELP_CAPTURE = "__z8lKeyboardHelpCapture";

function installKeyboardHelpCapture() {
  if (typeof window === "undefined") return;
  const host = window as Window & { [KEYBOARD_HELP_CAPTURE]?: boolean };
  if (host[KEYBOARD_HELP_CAPTURE]) return;
  host[KEYBOARD_HELP_CAPTURE] = true;
  window.addEventListener("keydown", onKeyboardHelpCapture, true);
}

function onKeyboardHelpCapture(event: KeyboardEvent) {
  const controller = keyboardHelpController;
  if (!controller) return;
  if (event.isComposing || event.key === "Process") return;

  if (eventMatchesShortcut(event, "keyboardHelp")) {
    const binding = getBinding("keyboardHelp");
    if (isTypingTarget(event.target) && !binding.meta) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    controller.close();
    return;
  }

  if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    event.stopImmediatePropagation();
    controller.dismiss();
    return;
  }

  const inFilter = event.target instanceof HTMLElement && Boolean(event.target.closest(".keyboard-help-search"));
  const letter = event.key.toLowerCase();
  const letterMove = !inFilter && !event.shiftKey && (letter === "j" || letter === "k") && event.key.length === 1;
  const listMove =
    event.key === "ArrowDown" ||
    event.key === "ArrowUp" ||
    event.key === "Home" ||
    event.key === "End" ||
    event.key === "PageDown" ||
    event.key === "PageUp" ||
    letterMove;
  if (!event.metaKey && !event.ctrlKey && !event.altKey && listMove) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const key = letter === "j" ? "ArrowDown" : letter === "k" ? "ArrowUp" : event.key;
    controller.move(key);
    return;
  }

  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    event.stopImmediatePropagation();
    controller.activate();
    return;
  }

  if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    event.stopImmediatePropagation();
    controller.tab(event.shiftKey);
    return;
  }

  if (event.metaKey || event.ctrlKey || event.altKey) {
    const key = event.key.toLowerCase();
    const inFilter = event.target instanceof HTMLElement && Boolean(event.target.closest(".keyboard-help-search"));
    const editing =
      inFilter && event.metaKey && !event.altKey && !event.ctrlKey && ["a", "c", "v", "x", "z"].includes(key);
    if (!editing) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
}

installKeyboardHelpCapture();

function isReturnable(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el === document.body || el === document.documentElement) return false;
  if (el.closest(".keyboard-help, .keyboard-help-root, .command-palette, .command-palette-root, .settings-overlay")) {
    return false;
  }
  if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
  const tag = el.tagName;
  if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return el.tabIndex >= 0;
}

export function rememberKeyboardHelpOpener(active: Element | null = document.activeElement): HTMLElement | null {
  document.querySelectorAll(`.${RETURN_CLASS}`).forEach((node) => node.classList.remove(RETURN_CLASS));
  if (active instanceof HTMLElement && isReturnable(active)) return active;
  return document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
}

export function restoreKeyboardHelpFocus(target: HTMLElement | null) {
  const el =
    target && target.isConnected
      ? target
      : document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
  if (!el) return;
  const paint = () => {
    if (!el.isConnected) return;
    el.classList.add(RETURN_CLASS);
    if (document.activeElement !== el) el.focus({ preventScroll: true });
  };
  paint();
  const frame = window.requestAnimationFrame(() => {
    const current = document.activeElement;
    const lost =
      !(current instanceof HTMLElement) ||
      current === document.body ||
      current === document.documentElement ||
      !current.isConnected;
    if (lost) paint();
  });
  const clear = () => {
    window.cancelAnimationFrame(frame);
    el.classList.remove(RETURN_CLASS);
    el.removeEventListener("blur", clear);
  };
  el.addEventListener("blur", clear);
}

function sequenceHaystack(sequenceKey: string | null): string {
  if (!sequenceKey) return "";
  const parts = goSequenceParts(getBinding("openGo"), sequenceKey);
  if (!parts.length) return "";
  return `${parts.join("")} ${parts.join(" ")}`.toLowerCase();
}

function helpSections(query: string, ctx: GoContext): {
  sections: HelpSection[];
  flat: HelpRow[];
} {
  const q = query.trim().toLowerCase();
  const sections = SHORTCUT_SECTIONS.map((section) => {
    const rows = SHORTCUTS.filter((shortcut) => {
      if (shortcut.section !== section.id) return false;
      if (!ctx.waitingEnabled && (shortcut.id === "navWaiting" || shortcut.id === "dismissWaiting")) return false;
      const label = shortcutNavLabel(shortcut.id, ctx.inboxSortMode) ?? shortcut.label;
      const sequenceKey = goTargetForShortcut(shortcut.id, ctx)?.key ?? null;
      if (!q) return true;
      const bindingLabel = formatShortcutLabel(getBinding(shortcut.id)).toLowerCase();
      const sequence = sequenceHaystack(sequenceKey);
      return (
        label.toLowerCase().includes(q) ||
        shortcut.description.toLowerCase().includes(q) ||
        bindingLabel.includes(q) ||
        sequence.includes(q) ||
        section.title.toLowerCase().includes(q)
      );
    }).map((shortcut): HelpRow => ({
      id: shortcut.id,
      label: shortcutNavLabel(shortcut.id, ctx.inboxSortMode) ?? shortcut.label,
      shortcutId: shortcut.id,
      sequenceKey: goTargetForShortcut(shortcut.id, ctx)?.key ?? null,
    }));
    return { id: section.id, title: section.title, rows };
  }).filter((section) => section.rows.length > 0);

  const go = sections.find((section) => section.id === "go");
  if (go) {
    for (const target of visibleGoTargets(ctx)) {
      if (target.shortcut) continue;
      const label = goTargetLabel(target, ctx.inboxSortMode);
      const sequence = sequenceHaystack(target.key);
      if (q && !label.toLowerCase().includes(q) && !sequence.includes(q) && !go.title.toLowerCase().includes(q)) continue;
      go.rows.push({
        id: `go-${target.id}`,
        label,
        shortcutId: null,
        sequenceKey: target.key,
      });
    }
  }

  return { sections, flat: sections.flatMap((section) => section.rows) };
}

export function KeyboardHelp({
  onClose,
  initialId = "",
  initialQuery = "",
  seedFocus = false,
}: {
  onClose: (options?: { restore?: boolean }) => void;
  initialId?: string;
  initialQuery?: string;
  seedFocus?: boolean;
}) {
  const prefs = useAppPrefs();
  const bindings = useShortcutBindings();
  const [query, setQuery] = useState(initialQuery);
  const goCtx: GoContext = {
    inboxSortMode: prefs.inboxSortMode,
    waitingEnabled: prefs.waitingEnabled,
    legacySentMailbox: prefs.legacySentMailbox,
  };
  const entries = useMemo(
    () => helpSections(query, goCtx),
    [query, prefs.waitingEnabled, prefs.inboxSortMode, prefs.legacySentMailbox, bindings],
  );
  const [active, setActive] = useState(() => {
    if (!initialId) return 0;
    const index = entries.flat.findIndex((row) => row.id === initialId);
    return index >= 0 ? index : 0;
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const querySeed = useRef(query);
  const didFocus = useRef(false);
  const activeIndex = entries.flat.length === 0 ? 0 : Math.min(active, entries.flat.length - 1);
  const activeId = entries.flat[activeIndex] ? `keyboard-help-${entries.flat[activeIndex].id}` : undefined;

  const openInSettings = (index: number) => {
    const item = entries.flat[index];
    if (!item) return;
    if (!item.shortcutId) {
      const target = visibleGoTargets(goCtx).find((entry) => entry.key === item.sequenceKey);
      if (!target) return;
      const action = goAction(target, goCtx);
      onClose();
      if (action.kind === "settings") actions().openSettings();
      else actions().selectNav(action.nav);
      return;
    }
    queueShortcutSettingsFocus(item.shortcutId);
    onClose({ restore: false });
    actions().openSettings("shortcuts");
  };

  const clearQuery = () => {
    setQuery("");
    inputRef.current?.focus();
  };
  const apiRef = useRef({
    close: () => onClose(),
    dismiss: () => onClose(),
    move: (_key: string) => {},
    activate: () => openInSettings(activeIndex),
    tab: (_shift: boolean) => {},
  });
  apiRef.current = {
    close: () => onClose(),
    dismiss: () => {
      if (query.trim()) {
        clearQuery();
        return;
      }
      onClose();
    },
    move: (key: string) => {
      if (!entries.flat.length) return;
      const page = 8;
      const next =
        key === "PageDown"
          ? Math.min(entries.flat.length - 1, activeIndex + page)
          : key === "PageUp"
            ? Math.max(0, activeIndex - page)
            : stepPersonItem(entries.flat.length, activeIndex, key);
      setActive(next);
      const row = document.getElementById(`keyboard-help-${entries.flat[next].id}`);
      const onRow =
        document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("keyboard-help-row");
      if (onRow) row?.focus({ preventScroll: true });
    },
    activate: () => {
      if (!entries.flat.length && query.trim()) {
        clearQuery();
        return;
      }
      openInSettings(activeIndex);
    },
    tab: (shift: boolean) => {
      const input = inputRef.current;
      const clear = clearRef.current;
      if (clear) {
        if (shift || document.activeElement === clear) input?.focus();
        else clear.focus({ preventScroll: true });
        return;
      }
      const onRow =
        document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("keyboard-help-row");
      if (shift || onRow) {
        input?.focus();
        return;
      }
      const row = activeId ? document.getElementById(activeId) : null;
      if (row) row.focus({ preventScroll: true });
      else input?.focus();
    },
  };

  useLayoutEffect(() => {
    keyboardHelpController = {
      close: () => apiRef.current.close(),
      dismiss: () => apiRef.current.dismiss(),
      move: (key) => apiRef.current.move(key),
      activate: () => apiRef.current.activate(),
      tab: (shift) => apiRef.current.tab(shift),
    };
    return () => {
      keyboardHelpController = null;
    };
  }, []);

  useEffect(() => {
    if (querySeed.current === query) return;
    querySeed.current = query;
    setActive(0);
  }, [query]);

  useLayoutEffect(() => {
    if (didFocus.current) return;
    didFocus.current = true;
    if (seedFocus && activeId) {
      const row = document.getElementById(activeId);
      if (row) {
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: "nearest" });
        return;
      }
    }
    inputRef.current?.focus();
  }, [activeId, seedFocus]);

  useLayoutEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const footerLabel = `${formatShortcutLabel(UP_BINDING)} ${formatShortcutLabel(DOWN_BINDING)} move, ${formatShortcutLabel(ENTER_BINDING)} rebind, ${formatShortcutLabel(ESCAPE_BINDING)} ${query.trim() ? "clear" : "close"}, ${formatShortcutLabel(SETTINGS_BINDING)} settings`;

  return createPortal(
    <div className="keyboard-help-root" role="presentation">
      <button
        className="keyboard-help-backdrop"
        type="button"
        tabIndex={-1}
        aria-label="Close keyboard shortcuts"
        onClick={() => onClose()}
      />
      <div className="keyboard-help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header className="keyboard-help-head">
          <h2>Keyboard shortcuts</h2>
        </header>
        <label className="keyboard-help-search">
          <Icon name="search" size={15} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter shortcuts"
            aria-label="Filter shortcuts"
            spellCheck={false}
            role="combobox"
            aria-expanded
            aria-controls="keyboard-help-list"
            aria-activedescendant={activeId}
          />
        </label>
        {entries.flat.length === 0 ? (
          <EmptyState
            id="keyboard-help-list"
            className="keyboard-help-empty"
            align="start"
            title="No shortcuts match"
            hint={
              query.trim() ? (
                <SurfaceHint label="Clear" binding={ESCAPE_BINDING} buttonRef={clearRef} onClick={clearQuery} />
              ) : null
            }
          />
        ) : (
          <div className="keyboard-help-list" id="keyboard-help-list" role="listbox" aria-label="Keyboard shortcuts">
            {entries.sections.map((section) => (
              <section key={section.id} className="keyboard-help-section">
                <h3 className="keyboard-help-kicker">{section.title}</h3>
                <div className="keyboard-help-rows">
                  {section.rows.map((row) => {
                    const index = entries.flat.findIndex((item) => item.id === row.id);
                    const selected = index === activeIndex;
                    return (
                      <button
                        key={row.id}
                        id={`keyboard-help-${row.id}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        data-keys-id={row.id}
                        className={selected ? "keyboard-help-row is-active" : "keyboard-help-row"}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => openInSettings(index)}
                      >
                        <strong>{row.label}</strong>
                        <span className="keyboard-help-bindings">
                          <ShortcutAlternates
                            binding={
                              row.shortcutId && getBinding(row.shortcutId).key ? getBinding(row.shortcutId) : null
                            }
                            sequence={
                              row.sequenceKey ? goSequenceParts(getBinding("openGo"), row.sequenceKey) : []
                            }
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        <footer className="keyboard-help-footer">
          <p className="keyboard-help-hints" aria-label={footerLabel}>
            <span>
              <ShortcutKeys binding={UP_BINDING} />
              <ShortcutKeys binding={DOWN_BINDING} />
              <ShortcutKeys binding={J_BINDING} />
              <ShortcutKeys binding={K_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              rebind
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              close
            </span>
            <span>
              <ShortcutKeys binding={SETTINGS_BINDING} />
              settings
            </span>
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
