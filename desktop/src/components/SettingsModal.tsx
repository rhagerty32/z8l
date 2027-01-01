import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import {
  clearSettingsNav,
  clearSettingsReturn,
  consumeSettingsNav,
  peekSettingsNav,
  resolveSettingsReturn,
  consumeSettingsTargetFocus,
  getSettingsTarget,
  getSettingsTargetGen,
  requestSettingsTarget,
  resolveSettingsTarget,
  settingsEscapeAction,
  settingsFindId,
  settingsFindUnfold,
  settingsFindsMatching,
  settingsQueryMatches,
  subscribeSettingsNav,
  subscribeSettingsTarget,
  type SettingsNavRequest,
} from "../settingsKeyboard";
import {
  eventMatchesShortcut,
  getShortcutFocusRequest,
  isRecordingShortcut,
  isTypingTarget,
} from "../shortcuts";
import { actions, useAppSelector, type AppState, type SettingsSection } from "../store";
import { labelPreview, settingsPreview, settingsPreviewFocusKey } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { Icon } from "../icons";
import { Settings } from "./Settings";
import { SETTINGS_SECTIONS, SettingsSidebar, pointerMovedToSettingsChrome, settingsSectionLabel } from "./SettingsSidebar";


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
  if (document.querySelector(".person-popover, .sp-acc-info-pop")) return true;
  if (document.querySelector(".label-color-picker")) return true;
  if (document.querySelector(".color-dial")) return true;
  // Nested editor modals (theme JSON, thread-row customize) own Escape.
  if (document.querySelector(".theme-editor-modal, .tl-editor-overlay")) return true;
  if (root?.querySelector(".label-delete-dialog")) return true;
  if (root?.querySelector(".filter-delete-dialog")) return true;
  if (root?.querySelector(".settings-filters.is-editing")) return true;
  if (root?.querySelector(".settings-slash.is-editing")) return true;
  if (root?.querySelector(".settings-signature.is-armed")) return true;
  if (root?.querySelector(".settings-general.is-editing")) return true;
  if (root?.querySelector(".settings-plugins.is-editing")) return true;
  if (root?.querySelector(".settings-theme.is-editing")) return true;
  if (root?.querySelector(".settings-accounts.is-signing")) return true;
  if (target instanceof HTMLElement && target.closest(".label-settings-edit")) return true;
  if (target instanceof HTMLElement && target.closest(".stats-name-edit")) return true;
  return false;
}

function shouldDeferSettingsTab(root: HTMLElement | null): boolean {
  if (isRecordingShortcut()) return true;
  if (document.querySelector(".label-color-picker")) return true;
  if (root?.querySelector(".label-delete-dialog")) return true;
  if (root?.querySelector(".filter-delete-dialog")) return true;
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
// Only the slices Settings actually renders. Background sync ticks
// (syncFraction, send queue, selection, compose…) must not repaint the modal.
const SETTINGS_KEYS = [
  "account", "settingsSection", "settingsSubpage", "settingsOpen", "people", "conversations",
  "syncLabel", "google", "nav", "gmailLabels", "uiPreview", "oauthConfigured",
  "electron", "messages", "listFill", "authError", "signingIn",
  "listPrefixes", "labelHotkeys",
] as const;

export function SettingsModal({ open }: { open: boolean }) {
  const state = useAppSelector(
    (s) => s,
    // Frozen while keep-alive hidden: mail sync must not repaint a closed modal.
    // Opening compares the live store again, so the last section does not stick.
    (a, b) => !open || SETTINGS_KEYS.every((key) => Object.is(a[key], b[key])),
  );
  return <SettingsModalView state={state} open={open} />;
}

function SettingsModalView({ state, open }: { state: AppState; open: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const previewSeed = useRef(settingsPreview()).current;
  const labelSeed = useRef(labelPreview()).current;
  const [query, setQuery] = useState(previewSeed.query);
  const queryRef = useRef(query);
  queryRef.current = query;
  const hadQuery = useRef(false);
  const targetId = useSyncExternalStore(subscribeSettingsTarget, getSettingsTarget, () => null);
  const targetGen = useSyncExternalStore(subscribeSettingsTarget, getSettingsTargetGen, () => 0);
  const [selectedKey, setSelectedKey] = useState<string | null>("close");
  const preview = state.settingsSection === "theme";
  const sectionTitle = settingsSectionLabel(state.settingsSection);
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) return;
    setQuery("");
    setSelectedKey("close");
    hadQuery.current = false;
  }, [open]);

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
    if (!open) return;
    restoreRef.current = resolveSettingsReturn(document.activeElement);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    // A seeded label color picker (or its Esc return) owns focus.
    if (labelSeed.mode !== "off") return;
    if (getShortcutFocusRequest().id) return;
    const root = dialogRef.current;
    const focusKey = settingsPreviewFocusKey(previewSeed);
    const seeded = focusKey
      ? root?.querySelector<HTMLElement>(`[data-settings-key="${CSS.escape(focusKey)}"]`)
      : null;
    const closeChip = root?.querySelector<HTMLElement>("[data-settings-key='close']");
    const activeNav = activeNavRow(root);
    const target = seeded ?? activeNav ?? closeChip ?? root;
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
  }, [open, previewSeed, labelSeed]);

  const runNavRef = useRef(runNavRequest);
  runNavRef.current = runNavRequest;
  const focusFilterRef = useRef(focusFilter);
  focusFilterRef.current = focusFilter;
  const closeRef = useRef(close);
  closeRef.current = close;

  const openFind = (id: string, focus = false) => {
    const find = resolveSettingsTarget(id);
    if (!find) return;
    if (state.settingsSection !== find.section) actions().selectSettingsSection(find.section);
    requestSettingsTarget(settingsFindId(find.label), focus);
  };

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      if (hadQuery.current) requestSettingsTarget(null);
      hadQuery.current = false;
      return;
    }
    hadQuery.current = true;
    const hits = settingsFindsMatching(q);
    if (!hits[0]) {
      requestSettingsTarget(null);
      return;
    }
    requestSettingsTarget(settingsFindId(hits[0].label));
    actions().selectSettingsSection(hits[0].section);
    setSelectedKey(hits[0].section);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    const hits = settingsFindsMatching(query);
    const findSections = new Set(hits.map((item) => item.section));
    const visible = SETTINGS_SECTIONS.filter(
      (section) => settingsQueryMatches(query, section.label, section.keywords) || findSections.has(section.id),
    );
    if (!visible.length) return;
    if (hits[0] && hits[0].section === state.settingsSection) return;
    if (!visible.some((section) => section.id === state.settingsSection)) {
      actions().selectSettingsSection(visible[0].id);
      setSelectedKey(visible[0].id);
    }
  }, [open, query, state.settingsSection]);

  useLayoutEffect(() => {
    if (!open) return;
    const root = dialogRef.current;
    if (!root) return;
    root.querySelectorAll(".is-settings-hit").forEach((el) => el.classList.remove("is-settings-hit"));
    const hits = settingsFindsMatching(query).filter((item) => item.section === state.settingsSection);
    const nodes = hits
      .map((item) => root.querySelector<HTMLElement>(`[data-settings-find="${CSS.escape(settingsFindId(item.label))}"]`))
      .filter((el): el is HTMLElement => Boolean(el));
    for (const node of nodes) node.classList.add("is-settings-hit");
    const target = targetId ? resolveSettingsTarget(targetId) : null;
    const sameSection = target != null && target.section === state.settingsSection;
    const focusId = sameSection && target ? settingsFindId(target.label) : null;
    if (sameSection && target) {
      const unfold = settingsFindUnfold(target);
      if (unfold) window.dispatchEvent(new CustomEvent("z8l-settings-unfold", { detail: unfold }));
    }
    const focus = consumeSettingsTargetFocus();
    const reveal = () => {
      const matches = focusId
        ? [...root.querySelectorAll<HTMLElement>(`[data-settings-find="${CSS.escape(focusId)}"]`)]
        : [];
      const node = matches.at(-1) ?? nodes[0];
      if (!node) return;
      let parent: HTMLElement | null = node.parentElement;
      while (parent) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
        parent = parent.parentElement;
      }
      node.classList.add("is-settings-hit");
      node.scrollIntoView({ block: "start" });
      if (!focus) return;
      const control = node.querySelector<HTMLElement>(
        "input, button, select, textarea, [role='switch'], [role='radio'], a[href]",
      );
      (control ?? node).focus({ preventScroll: true });
    };
    reveal();
    const frame = window.requestAnimationFrame(reveal);
    return () => window.cancelAnimationFrame(frame);
  }, [open, query, state.settingsSection, targetId, targetGen]);

  useLayoutEffect(() => {
    if (!open) return;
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
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (isRecordingShortcut()) return;
      if (document.querySelector(".color-dial")) return;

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

      if (eventMatchesShortcut(event, "searchMail")) {
        const slashTarget = event.target instanceof HTMLElement ? event.target : null;
        if (!slashTarget?.closest("input, textarea, [contenteditable='true']")) {
          event.preventDefault();
          event.stopPropagation();
          focusFilterRef.current();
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
  }, [open]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.dataset.settingsKey === "filter") {
      const finds = settingsFindsMatching(query);
      const down = event.key === "ArrowDown" || event.key === "Home" || event.key === "End";
      const up = event.key === "ArrowUp";
      if ((down || up) && finds.length) {
        event.preventDefault();
        event.stopPropagation();
        const ids = finds.map((item) => settingsFindId(item.label));
        const current = ids.indexOf(getSettingsTarget() ?? "");
        const moveKey = event.key === "ArrowUp" ? "ArrowUp" : event.key === "ArrowDown" ? "ArrowDown" : event.key;
        const next = finds[stepPersonItem(ids.length, current, moveKey)];
        if (next) openFind(settingsFindId(next.label));
        return;
      }
      if ((event.key === "Enter" || event.key === "ArrowRight") && finds.length && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        const id = getSettingsTarget() ?? settingsFindId(finds[0].label);
        openFind(id, true);
        return;
      }
      const navs = settingsNavRows(dialogRef.current);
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
    const down = event.key === "ArrowDown" || eventMatchesShortcut(event.nativeEvent, "settingsNextSection");
    const up = event.key === "ArrowUp" || eventMatchesShortcut(event.nativeEvent, "settingsPreviousSection");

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

  // Hover moves the keyboard cursor onto a row. Leaving that row should put the
  // cursor back on whatever actually has focus, so a passed-over section does not
  // stay painted like a second current page.
  const releasePointerSelection = () => {
    const root = dialogRef.current;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root?.contains(active)) {
      setSelectedKey(null);
      return;
    }
    if (active.dataset.settingsKey === "filter") {
      setSelectedKey(activeNavRow(root)?.dataset.settingsKey ?? null);
      return;
    }
    setSelectedKey(active.dataset.settingsKey ?? null);
  };

  // Keep-alive: after first open the shell/sidebar/General stay mounted hidden,
  // so reopening is a style flip. While closed it carries none of the marker
  // classes other surfaces probe for (.settings-overlay/.settings-modal), no
  // dialog role, is inert, and renders General only so polling sections
  // (Stats/Devices/…) unmount instead of ticking behind the mail.
  const paneState = open ? state : { ...state, settingsSection: "general" as const };
  return createPortal(
    <div
      className={
        open
          ? preview
            ? "settings-overlay is-preview"
            : "settings-overlay"
          : "settings-keepalive"
      }
      role="presentation"
      aria-hidden={!open}
      // @ts-expect-error inert is supported in Electron/Chromium; React types lag.
      inert={!open ? "" : undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className={open ? "settings-modal" : "settings-keepalive-modal"}
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <h2 id="settings-modal-title" className="sr-only">
          {sectionTitle}
        </h2>
        <button
          className={["settings-modal-close", selectedKey === "close" ? "is-selected" : ""].filter(Boolean).join(" ")}
          type="button"
          aria-label="Close"
          data-settings-item=""
          data-settings-key="close"
          onClick={close}
          onFocus={() => setSelectedKey("close")}
          onPointerEnter={() => setSelectedKey("close")}
          onPointerLeave={(event) => {
            if (pointerMovedToSettingsChrome(event.relatedTarget)) return;
            releasePointerSelection();
          }}
        >
          <Icon name="close" size={15} />
        </button>
        <div className="settings-modal-body">
          <div className="settings-modal-nav-well">
            <label className="settings-modal-filter">
              <Icon name="search" size={15} />
              <input
                ref={filterRef}
                type="search"
                value={query}
                data-settings-key="filter"
                placeholder="Search"
                aria-label="Search settings"
                aria-controls="settings-section-nav"
                spellCheck={false}
                onChange={(event) => setQuery(event.target.value)}
                onFocus={() => setSelectedKey(activeNavRow(dialogRef.current)?.dataset.settingsKey ?? null)}
              />
              {query ? (
                <button
                  type="button"
                  className="settings-filter-clear"
                  aria-label="Clear search"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setQuery("");
                    filterRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              ) : (
                <span className="settings-filter-slash" aria-hidden="true">
                  /
                </span>
              )}
            </label>
            <SettingsSidebar
              state={state}
              query={query}
              selectedKey={selectedKey}
              selectedFindId={targetId}
              onSelectKey={setSelectedKey}
              onOpenFind={(id) => openFind(id, true)}
              onPointerSelectionEnd={releasePointerSelection}
            />
          </div>
          <div className="settings-modal-pane-well">
            <Settings state={paneState} />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
