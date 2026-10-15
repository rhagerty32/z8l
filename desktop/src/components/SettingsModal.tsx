import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { stepPersonItem } from "../personPopoverNav";
import { getShortcutFocusRequest, isRecordingShortcut, type ShortcutBinding } from "../shortcuts";
import { actions, type AppState } from "../store";
import { labelPreview, settingsPreview, settingsPreviewFocusKey } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutKeys } from "./ShortcutHint";
import { Settings } from "./Settings";
import { SettingsSidebar, settingsSectionLabel } from "./SettingsSidebar";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function isVisibleFocusable(el: HTMLElement): boolean {
  if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  return el.offsetParent !== null;
}

function settingsFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisibleFocusable);
}

function settingsNavRows(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-settings-nav]")).filter(isVisibleFocusable);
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

export function SettingsModal({ state }: { state: AppState }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const previewSeed = useRef(settingsPreview()).current;
  const labelSeed = useRef(labelPreview()).current;
  const [selectedKey, setSelectedKey] = useState<string | null>("close");
  const preview = state.settingsSection === "theme";
  const sectionTitle = settingsSectionLabel(state.settingsSection);

  const close = () => {
    const restore = settingsReturnTarget(restoreRef.current);
    actions().closeSettings();
    restoreContextMenuFocus(restore);
  };

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    if (active === document.body || active === document.documentElement) return;
    if (dialogRef.current?.contains(active) || active.closest(".settings-overlay")) return;
    restoreRef.current = active;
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
    const closeChip = root?.querySelector<HTMLElement>("[data-settings-key='close']");
    const target = seeded ?? closeChip ?? root;
    target?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    setSelectedKey(target?.dataset.settingsKey ?? null);
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target) {
        target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [previewSeed, labelSeed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape") {
        if (shouldIgnoreEscape(event.target, dialogRef.current)) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      if (shouldDeferSettingsTab(dialogRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      const focusables = settingsFocusables(dialogRef.current);
      if (!focusables.length) {
        dialogRef.current?.focus({ preventScroll: true });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? focusables.indexOf(target) : -1;
      const next = focusables[stepPersonItem(focusables.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      const key = next?.closest("[data-settings-key]");
      setSelectedKey(key instanceof HTMLElement ? (key.dataset.settingsKey ?? null) : null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const navs = settingsNavRows(dialogRef.current);
    if (
      target?.dataset.settingsKey === "close" &&
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      navs.length
    ) {
      event.preventDefault();
      event.stopPropagation();
      const current = navs.findIndex((el) => el.classList.contains("is-active"));
      const next = event.key === "ArrowUp" ? navs[navs.length - 1] : navs[Math.max(current, 0)];
      next?.focus({ preventScroll: true });
      setSelectedKey(next?.dataset.settingsKey ?? null);
      return;
    }
    const activeNav = target ? navs.indexOf(target) : -1;
    if (activeNav < 0) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      event.stopPropagation();
      const next = navs[stepPersonItem(navs.length, activeNav, event.key)] ?? null;
      next?.focus({ preventScroll: true });
      setSelectedKey(next?.dataset.settingsKey ?? null);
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
            <SettingsSidebar state={state} selectedKey={selectedKey} onSelectKey={setSelectedKey} />
          </div>
          <div className="settings-modal-pane-well">
            <Settings state={state} />
          </div>
        </div>
        <p className="settings-modal-hints">
          <span>
            <ShortcutKeys binding={UP_BINDING} />
            <ShortcutKeys binding={DOWN_BINDING} />
            sections
          </span>
          <span>
            <ShortcutKeys binding={ESCAPE_BINDING} />
            close
          </span>
        </p>
      </div>
    </div>,
    document.body,
  );
}
