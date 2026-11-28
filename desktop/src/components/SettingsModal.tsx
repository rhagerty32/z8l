import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import {
  clearSettingsNav,
  clearSettingsReturn,
  consumeSettingsNav,
  peekSettingsNav,
  resolveSettingsReturn,
  settingsEscapeAction,
  settingsQueryMatches,
  subscribeSettingsNav,
  type SettingsNavRequest,
} from "../settingsKeyboard";
import {
  eventMatchesShortcut,
  getShortcutFocusRequest,
  isRecordingShortcut,
  isTypingTarget,
  type ShortcutBinding,
} from "../shortcuts";
import { actions, useAppState, type AppState, type SettingsSection } from "../store";
import { labelPreview, settingsPreview, settingsPreviewFocusKey } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { Icon } from "../icons";
import { ShortcutKeys } from "./ShortcutHint";
import { Settings } from "./Settings";
import { SETTINGS_SECTIONS, SettingsSidebar, settingsSectionLabel } from "./SettingsSidebar";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const LEFT_BINDING: ShortcutBinding = { key: "arrowleft" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const TAB_BINDING: ShortcutBinding = { key: "tab", shift: true };
const J_BINDING: ShortcutBinding = { key: "j" };
const K_BINDING: ShortcutBinding = { key: "k" };

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusSettingsTarget(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  el.scrollIntoView({ block: "nearest" });
}

function isVisibleFocusable(el: HTMLElement): boolean {
  if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  if (el.getAttribute("tabindex") === "-1") return false;
  return el.offsetParent !== null || el === document.activeElement;
}

function settingsFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisibleFocusable);
}

function settingsNavRows(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-settings-nav]")).filter(
    (el) => el.getAttribute("aria-hidden") !== "true" && !("disabled" in el && (el as HTMLButtonElement).disabled),
  );
}

function activeNavRow(root: HTMLElement | null): HTMLElement | null {
  return root?.querySelector<HTMLElement>(".settings-nav-row.is-active") ?? settingsNavRows(root)[0] ?? null;
}

function firstPaneControl(root: HTMLElement | null): HTMLElement | null {
  const pane = root?.querySelector<HTMLElement>(".settings-pane");
  if (!pane) return null;
  return settingsFocusables(pane)[0] ?? null;
}

function shouldIgnoreEscape(target: EventTarget | null, root: HTMLElement | null): boolean {
  if (isRecordingShortcut()) return true;
  if (document.querySelector(".keyboard-help")) return true;
  if (document.querySelector(".label-color-picker")) return true;
  if (root?.querySelector(".label-delete-dialog")) return true;
  if (root?.querySelector(".settings-slash.is-editing")) return true;
  if (root?.querySelector(".settings-signature.is-armed")) return true;
  if (root?.querySelector(".settings-general.is-editing")) return true;
  if (root?.querySelector(".settings-plugins.is-editing")) return true;
  if (root?.querySelector(".settings-theme.is-editing")) return true;
  if (root?.querySelector(".settings-accounts.is-signing")) return true;
  if (target instanceof HTMLElement && target.closest(".label-settings-edit")) return true;
  return false;
}

function shouldDeferSettingsTab(root: HTMLElement | null): boolean {
  if (isRecordingShortcut()) return true;
  if (document.querySelector(".label-color-picker")) return true;
  if (root?.querySelector(".label-delete-dialog")) return true;
  return false;
}

function isFieldTarget(target: EventTarget | null): boolean {
  return isTypingTarget(target);
}

function radioItems(group: HTMLElement): HTMLElement[] {
  return Array.from(group.querySelectorAll<HTMLElement>("[role='radio']")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    return true;
  });
}

/** Opener that should receive the presence ring when Settings closes. */
function settingsReturnTarget(stored: HTMLElement | null): HTMLElement | null {
  if (
    stored?.isConnected &&
    stored !== document.body &&
    stored !== document.documentElement &&
    !stored.closest(".settings-overlay, .settings-modal")
  ) {
    return stored;
  }
  return document.querySelector<HTMLElement>("[data-sidebar-account]");
}

/** Mounted only while Settings is open. */
export function SettingsModal() {
  const state = useAppState();
  return <SettingsModalView state={state} />;
}

function SettingsModalView({ state }: { state: AppState }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const previewSeed = useRef(settingsPreview()).current;
  const labelSeed = useRef(labelPreview()).current;
  const [query, setQuery] = useState(previewSeed.query);
  const queryRef = useRef(query);
  queryRef.current = query;
  const [selectedKey, setSelectedKey] = useState<string | null>("close");
  const preview = state.settingsSection === "theme";
  const sectionTitle = settingsSectionLabel(state.settingsSection);
  const filterRef = useRef<HTMLInputElement>(null);

  const close = () => {
    const restore = settingsReturnTarget(restoreRef.current);
    clearSettingsReturn();
    clearSettingsNav();
    actions().closeSettings();
    restoreContextMenuFocus(restore);
  };

  const focusNav = (row: HTMLElement | null | undefined) => {
    if (!row) return;
    focusSettingsTarget(row);
    setSelectedKey(row.dataset.settingsKey ?? null);
  };

  const focusFilter = () => {
    const input = filterRef.current;
    if (!input) {
      focusNav(activeNavRow(dialogRef.current));
      return;
    }
    focusSettingsTarget(input);
    const active = activeNavRow(dialogRef.current);
    setSelectedKey(active?.dataset.settingsKey ?? null);
  };

  const enterSection = (section: SettingsSection | null) => {
    if (section) actions().selectSettingsSection(section);
    window.requestAnimationFrame(() => {
      const first = firstPaneControl(dialogRef.current);
      if (!first) {
        focusNav(activeNavRow(dialogRef.current));
        return;
      }
      focusSettingsTarget(first);
      setSelectedKey(null);
    });
  };

  const openNav = (row: HTMLElement | null | undefined) => {
    const section = row?.dataset.settingsKey as SettingsSection | undefined;
    if (!section) return;
    enterSection(section);
  };

  const runNavRequest = (kind: SettingsNavRequest) => {
    const root = dialogRef.current;
    if (kind === "enter") {
      openNav(activeNavRow(root));
      return;
    }
    focusNav(activeNavRow(root));
  };

  useLayoutEffect(() => {
    restoreRef.current = resolveSettingsReturn(document.activeElement);
  }, []);

  useLayoutEffect(() => {
    // A seeded label color picker (or its Esc return) owns focus.
    if (labelSeed.mode !== "off") return;
    if (getShortcutFocusRequest().id) return;
    const root = dialogRef.current;
    const focusKey = settingsPreviewFocusKey(previewSeed);
    const seeded = focusKey
      ? root?.querySelector<HTMLElement>(`[data-settings-key="${CSS.escape(focusKey)}"]`)
      : null;
    const filter = root?.querySelector<HTMLElement>("[data-settings-key='filter']");
    const closeChip = root?.querySelector<HTMLElement>("[data-settings-key='close']");
    const activeNav = activeNavRow(root);
    const target =
      seeded ?? (previewSeed.mode === "off" ? filter : null) ?? activeNav ?? closeChip ?? root;
    focusSettingsTarget(target ?? null);
    setSelectedKey(
      target?.dataset.settingsKey === "filter"
        ? (activeNav?.dataset.settingsKey ?? null)
        : (target?.dataset.settingsKey ?? null),
    );
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target) focusSettingsTarget(target);
    });
    return () => window.cancelAnimationFrame(id);
  }, [previewSeed, labelSeed]);

  const runNavRef = useRef(runNavRequest);
  runNavRef.current = runNavRequest;
  const focusFilterRef = useRef(focusFilter);
  focusFilterRef.current = focusFilter;
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const visible = SETTINGS_SECTIONS.filter((section) =>
      settingsQueryMatches(query, section.label, section.keywords),
    );
    if (!visible.length) return;
    if (!visible.some((section) => section.id === state.settingsSection)) {
      actions().selectSettingsSection(visible[0].id);
      setSelectedKey(visible[0].id);
    }
  }, [query, state.settingsSection]);

  useLayoutEffect(() => {
    let frame = 0;
    const apply = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const kind = consumeSettingsNav();
        if (kind) runNavRef.current(kind);
      });
    };
    if (peekSettingsNav()) apply();
    const unsubscribe = subscribeSettingsNav(apply);
    return () => {
      window.cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (isRecordingShortcut()) return;

      if (eventMatchesShortcut(event, "openSettings")) {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }

      if (!isFieldTarget(event.target) && !event.repeat) {
        if (eventMatchesShortcut(event, "settingsNextSection") && event.key !== "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          const navs = settingsNavRows(dialogRef.current);
          const current = navs.findIndex((el) => el.classList.contains("is-active"));
          const next = navs[stepPersonItem(navs.length, current, "ArrowDown")];
          if (next?.dataset.settingsKey) {
            actions().selectSettingsSection(next.dataset.settingsKey as SettingsSection);
          }
          window.requestAnimationFrame(() => focusNav(activeNavRow(dialogRef.current)));
          return;
        }
        if (eventMatchesShortcut(event, "settingsPreviousSection") && event.key !== "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          const navs = settingsNavRows(dialogRef.current);
          const current = navs.findIndex((el) => el.classList.contains("is-active"));
          const next = navs[stepPersonItem(navs.length, current, "ArrowUp")];
          if (next?.dataset.settingsKey) {
            actions().selectSettingsSection(next.dataset.settingsKey as SettingsSection);
          }
          window.requestAnimationFrame(() => focusNav(activeNavRow(dialogRef.current)));
          return;
        }
        if (eventMatchesShortcut(event, "settingsOpenSection") && event.key !== "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          openNav(activeNavRow(dialogRef.current));
          return;
        }
        if (eventMatchesShortcut(event, "settingsBackToSections") && event.key !== "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          focusNav(activeNavRow(dialogRef.current));
          return;
        }
      }

      if (event.key === "Escape") {
        if (shouldIgnoreEscape(event.target, dialogRef.current)) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        const pane = dialogRef.current?.querySelector(".settings-pane");
        const inPane = Boolean(target && pane?.contains(target) && !target.closest("[data-settings-nav]"));
        const action = settingsEscapeAction({ query: queryRef.current, inPane, nested: false });
        event.preventDefault();
        event.stopPropagation();
        if (action === "back-to-filter") {
          focusFilterRef.current();
          return;
        }
        if (action === "clear-query") {
          setQuery("");
          focusFilterRef.current();
          return;
        }
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      if (shouldDeferSettingsTab(dialogRef.current)) return;
      const root = dialogRef.current;
      const pane = root?.querySelector<HTMLElement>(".settings-pane") ?? null;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.shiftKey && target && pane?.contains(target)) {
        const paneStops = settingsFocusables(pane);
        if (paneStops[0] === target) {
          event.preventDefault();
          event.stopPropagation();
          focusNav(activeNavRow(root));
          return;
        }
      }
      event.preventDefault();
      event.stopPropagation();
      const focusables = settingsFocusables(root);
      if (!focusables.length) {
        root?.focus({ preventScroll: true });
        return;
      }
      const active = target ? focusables.indexOf(target) : -1;
      const next = focusables[stepPersonItem(focusables.length, active, "Tab", event.shiftKey)];
      focusSettingsTarget(next);
      const key = next?.closest("[data-settings-key]");
      setSelectedKey(key instanceof HTMLElement ? (key.dataset.settingsKey ?? null) : null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.dataset.settingsKey === "filter") {
      const navs = settingsNavRows(dialogRef.current);
      const down = event.key === "ArrowDown" || event.key === "Home" || event.key === "End";
      const up = event.key === "ArrowUp";
      if ((down || up) && navs.length) {
        event.preventDefault();
        event.stopPropagation();
        const current = navs.findIndex((el) => el.classList.contains("is-active"));
        const moveKey = event.key === "ArrowUp" ? "ArrowUp" : event.key === "ArrowDown" ? "ArrowDown" : event.key;
        const next = navs[stepPersonItem(navs.length, current, moveKey)] ?? null;
        const section = next?.dataset.settingsKey as SettingsSection | undefined;
        if (section) actions().selectSettingsSection(section);
        setSelectedKey(section ?? null);
        return;
      }
      if ((event.key === "Enter" || event.key === "ArrowRight") && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        openNav(activeNavRow(dialogRef.current));
      }
      return;
    }
    if (!target || isFieldTarget(target)) return;

    const group = target.closest<HTMLElement>("[role='radiogroup']");
    if (group && dialogRef.current?.contains(group) && !target.closest("[data-settings-nav]")) {
      const items = radioItems(group);
      if (
        items.length > 1 &&
        (event.key === "ArrowRight" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowUp" ||
          event.key === "Home" ||
          event.key === "End")
      ) {
        const current = items.findIndex((el) => el === target || el.contains(target));
        const index =
          current >= 0 ? current : Math.max(0, items.findIndex((el) => el.getAttribute("aria-checked") === "true"));
        const atStart = index <= 0;
        if ((event.key === "ArrowLeft" || event.key === "ArrowUp") && atStart && event.key === "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          focusNav(activeNavRow(dialogRef.current));
          return;
        }
        if ((event.key === "ArrowLeft" || event.key === "ArrowUp") && atStart) return;
        const atEnd = index >= items.length - 1;
        if ((event.key === "ArrowRight" || event.key === "ArrowDown") && atEnd) return;
        event.preventDefault();
        event.stopPropagation();
        const moveKey =
          event.key === "ArrowUp" ? "ArrowLeft" : event.key === "ArrowDown" ? "ArrowRight" : event.key;
        const next = items[stepPersonItem(items.length, index, moveKey)];
        if (!next || next === items[index]) return;
        focusSettingsTarget(next);
        next.click();
        return;
      }
    }

    const pane = dialogRef.current?.querySelector(".settings-pane");
    if (
      event.key === "ArrowLeft" &&
      pane?.contains(target) &&
      !target.closest("[data-settings-nav]") &&
      !target.closest("[role='radiogroup']")
    ) {
      event.preventDefault();
      event.stopPropagation();
      focusNav(activeNavRow(dialogRef.current));
      return;
    }

    const navs = settingsNavRows(dialogRef.current);
    const letter = event.key.toLowerCase();
    const down =
      event.key === "ArrowDown" ||
      (!event.shiftKey && letter === "j") ||
      eventMatchesShortcut(event.nativeEvent, "settingsNextSection");
    const up =
      event.key === "ArrowUp" ||
      (!event.shiftKey && letter === "k") ||
      eventMatchesShortcut(event.nativeEvent, "settingsPreviousSection");

    if (target.dataset.settingsKey === "close" && (down || up) && navs.length) {
      event.preventDefault();
      event.stopPropagation();
      const current = navs.findIndex((el) => el.classList.contains("is-active"));
      const next = up && !down ? navs[navs.length - 1] : navs[Math.max(current, 0)];
      focusNav(next);
      return;
    }

    const activeNav = navs.indexOf(target);
    if (activeNav < 0) return;

    if (
      (event.key === "Enter" || event.key === " " || event.key === "ArrowRight") &&
      !event.shiftKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      openNav(navs[activeNav]);
      return;
    }

    if (down || up || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const moveKey = down && event.key !== "Home" && event.key !== "End" ? "ArrowDown" : up ? "ArrowUp" : event.key;
      const next = navs[stepPersonItem(navs.length, activeNav, moveKey)] ?? null;
      const section = next?.dataset.settingsKey as SettingsSection | undefined;
      if (section) actions().selectSettingsSection(section);
      focusNav(next);
    }
  };

  const chipClass = (key: string) =>
    ["attach-preview-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

  return createPortal(
    <div
      className={preview ? "settings-overlay is-preview" : "settings-overlay"}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <header className="settings-modal-head">
          <div className="settings-modal-heading">
            <span className="settings-modal-kicker">Preferences</span>
            <strong id="settings-modal-title">{sectionTitle}</strong>
          </div>
          <button
            className={chipClass("close")}
            type="button"
            data-settings-item=""
            data-settings-key="close"
            onClick={close}
            onFocus={() => setSelectedKey("close")}
            onPointerEnter={() => setSelectedKey("close")}
          >
            Close
            <ShortcutKeys binding={ESCAPE_BINDING} />
          </button>
        </header>
        <div className="settings-modal-body">
          <div className="settings-modal-nav-well">
            <label className="settings-modal-filter">
              <Icon name="search" size={15} />
              <input
                ref={filterRef}
                type="search"
                value={query}
                data-settings-key="filter"
                placeholder="Filter settings"
                aria-label="Filter settings"
                aria-controls="settings-section-nav"
                spellCheck={false}
                onChange={(event) => setQuery(event.target.value)}
                onFocus={() => setSelectedKey(activeNavRow(dialogRef.current)?.dataset.settingsKey ?? null)}
              />
            </label>
            <SettingsSidebar
              state={state}
              query={query}
              selectedKey={selectedKey}
              onSelectKey={setSelectedKey}
            />
          </div>
          <div className="settings-modal-pane-well">
            <Settings state={state} />
          </div>
        </div>
        <p className="settings-modal-hints">
          <span>type to filter</span>
          <span>
            <ShortcutKeys binding={UP_BINDING} />
            <ShortcutKeys binding={DOWN_BINDING} />
            <ShortcutKeys binding={J_BINDING} />
            <ShortcutKeys binding={K_BINDING} />
            sections
          </span>
          <span>
            <ShortcutKeys binding={ENTER_BINDING} />
            open
          </span>
          <span>
            <ShortcutKeys binding={LEFT_BINDING} />
            <ShortcutKeys binding={TAB_BINDING} />
            list
          </span>
          <span>
            <ShortcutKeys binding={ESCAPE_BINDING} />
            back
          </span>
        </p>
      </div>
    </div>,
    document.body,
  );
}
