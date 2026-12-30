import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { colorsEqual, GMAIL_LABEL_PALETTE } from "../labelStorage";
import { stepPersonItem } from "../personPopoverNav";
import {
  bindingFromEvent,
  findBindingConflict,
  LABEL_HOTKEY_SCOPES,
  setLabelHotkeyRecording,
  type ShortcutBinding,
} from "../shortcuts";
import { actions } from "../store";
import type { GmailLabel } from "../types";

/** Label dialogs shared by the sidebar label menu (color, shortcut, delete). */

const COLOR_GRID_COLS = 8;

function colorKey(color: { backgroundColor: string } | string | null | undefined): string {
  if (!color) return "default";
  const hex = typeof color === "string" ? color : color.backgroundColor;
  return hex.replace(/^#/, "").toLowerCase();
}

function colorIndexForKey(key: string | null): number {
  if (!key || key === "default") return 0;
  const paletteIndex = GMAIL_LABEL_PALETTE.findIndex((swatch) => colorKey(swatch) === key);
  if (paletteIndex >= 0) return paletteIndex + 1;
  const index = Number(key);
  if (Number.isFinite(index) && index >= 0 && index <= GMAIL_LABEL_PALETTE.length) return index;
  return 0;
}

function stepColorIndex(length: number, current: number, key: string, cols: number): number {
  if (length <= 0) return -1;
  const last = length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (key === "ArrowRight") return current < 0 ? 0 : (current + 1) % length;
  if (key === "ArrowLeft") return current < 0 ? last : (current - 1 + length) % length;
  if (key === "ArrowDown") {
    if (current <= 0) return Math.min(1, last);
    return Math.min(last, current + cols);
  }
  if (key === "ArrowUp") {
    if (current <= 0) return 0;
    if (current <= cols) return 0;
    return current - cols;
  }
  return current < 0 ? 0 : current;
}

export function LabelDeleteDialog({
  label,
  onCancel,
  onConfirm,
  window: windowScope = false,
}: {
  label: GmailLabel;
  onCancel: () => void;
  onConfirm: () => void;
  /** Cover the whole window. The settings pane uses the default, which stays inside that pane. */
  window?: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [selectedKey, setSelectedKey] = useState<"cancel" | "confirm">("cancel");

  useLayoutEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const focusables = Array.from(
        cardRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
      );
      if (!focusables.length) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? focusables.indexOf(target) : -1;
      const next = focusables[stepPersonItem(focusables.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      const key = next?.dataset.labelDelete;
      if (key === "cancel" || key === "confirm") setSelectedKey(key);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const chipClass = (key: "cancel" | "confirm") =>
    [
      "attach-preview-chip",
      key === "confirm" ? "is-danger" : "",
      selectedKey === key ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <div
      className={windowScope ? "label-delete-dialog is-window" : "label-delete-dialog"}
      role="dialog"
      aria-modal="true"
      aria-labelledby="label-delete-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div ref={cardRef} className="attach-preview-card label-delete-card" tabIndex={-1}>
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">Labels</span>
            <strong id="label-delete-title">Delete “{label.name}”?</strong>
          </div>
        </header>
        <p className="label-delete-copy">Removed from every conversation. Mail stays.</p>
        <footer className="attach-preview-footer">
          <div className="attach-preview-actions">
            <button
              ref={cancelRef}
              className={chipClass("cancel")}
              type="button"
              data-label-delete="cancel"
              onClick={onCancel}
              onFocus={() => setSelectedKey("cancel")}
              onPointerEnter={() => setSelectedKey("cancel")}
            >
              Cancel
            </button>
            <button
              className={chipClass("confirm")}
              type="button"
              data-label-delete="confirm"
              onClick={onConfirm}
              onFocus={() => setSelectedKey("confirm")}
              onPointerEnter={() => setSelectedKey("confirm")}
            >
              Delete label
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export function LabelColorPicker({
  selected,
  onPick,
  onClose,
  anchorId,
  initialKey = null,
}: {
  selected?: GmailLabel["color"];
  onPick: (color: GmailLabel["color"] | null) => void;
  /** Esc restores the swatch presence ring. Pointer dismiss only returns focus. */
  onClose: (restore: boolean) => void;
  anchorId: string;
  initialKey?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [placed, setPlaced] = useState(false);
  const startIndex = colorIndexForKey(initialKey);
  const [focusIndex, setFocusIndex] = useState(startIndex);
  const itemCount = GMAIL_LABEL_PALETTE.length + 1;

  const focusItem = (index: number) => {
    const next = Math.max(0, Math.min(itemCount - 1, index));
    setFocusIndex(next);
    const el = ref.current?.querySelector<HTMLElement>(`[data-color-index="${next}"]`);
    el?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const picker = ref.current;
    const anchor = document.querySelector<HTMLElement>(`[data-label-swatch="${anchorId}"]`);
    if (!picker) return;
    if (!anchor) {
      const p = picker.getBoundingClientRect();
      setCoords({ top: Math.max(12, (window.innerHeight - p.height) / 2), left: Math.max(12, (window.innerWidth - p.width) / 2) });
      setPlaced(true);
      return;
    }
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const p = picker.getBoundingClientRect();
      let top = a.bottom + 6;
      let left = a.left;
      if (top + p.height > window.innerHeight - 12) top = Math.max(12, a.top - 6 - p.height);
      if (left + p.width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - 12 - p.width);
      setCoords({ top, left });
      setPlaced(true);
    };
    place();
    const id = window.requestAnimationFrame(place);
    return () => window.cancelAnimationFrame(id);
  }, [anchorId]);

  useLayoutEffect(() => {
    focusItem(startIndex);
    const id = window.requestAnimationFrame(() => {
      const el = ref.current?.querySelector<HTMLElement>(`[data-color-index="${startIndex}"]`);
      if (el && document.activeElement !== el) el.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (ref.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-label-swatch]")) return;
      onClose(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        focusItem(stepPersonItem(itemCount, focusIndex, "Tab", event.shiftKey));
        return;
      }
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
        focusItem(stepColorIndex(itemCount, focusIndex, event.key, COLOR_GRID_COLS));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [focusIndex, itemCount, onClose]);

  return createPortal(
    <div
      ref={ref}
      className="label-color-picker"
      role="dialog"
      aria-label="Label color"
      style={{ top: coords.top, left: coords.left, visibility: placed ? "visible" : "hidden" }}
    >
      <span className="label-color-kicker">Color</span>
      <div className="label-color-well">
        <button
          className={focusIndex === 0 ? "label-color-default is-selected" : "label-color-default"}
          type="button"
          data-color-index="0"
          data-label-color-key="default"
          onFocus={() => setFocusIndex(0)}
          onClick={() => onPick(null)}
        >
          Default
        </button>
        <div className="label-color-grid" role="listbox" aria-label="Palette">
          {GMAIL_LABEL_PALETTE.map((swatch, i) => {
            const index = i + 1;
            const active = colorsEqual(selected, swatch);
            const key = colorKey(swatch);
            return (
              <button
                key={swatch.backgroundColor}
                className={[
                  "label-color-dot",
                  active ? "is-active" : "",
                  focusIndex === index ? "is-selected" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                type="button"
                role="option"
                aria-selected={active}
                data-color-index={index}
                data-label-color-key={key}
                style={{ background: swatch.backgroundColor }}
                title={swatch.backgroundColor}
                aria-label={swatch.backgroundColor}
                onFocus={() => setFocusIndex(index)}
                onClick={() => onPick(swatch)}
              />
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Record a hotkey that toggles this label on the open thread. */
export function LabelShortcutDialog({ label, onClose }: { label: GmailLabel; onClose: () => void }) {
  const [note, setNote] = useState(`Type a shortcut for ${label.name}.`);
  useEffect(() => {
    setLabelHotkeyRecording(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) { onClose(); return; }
      if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        actions().clearLabelHotkey(label.id);
        onClose();
        return;
      }
      const binding: ShortcutBinding | null = bindingFromEvent(e);
      if (!binding?.key) return;
      const conflict = findBindingConflict(binding, LABEL_HOTKEY_SCOPES)?.label;
      if (conflict) { setNote(`Already used for \u201c${conflict}\u201d.`); return; }
      actions().assignLabelHotkey(label.id, binding);
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); setLabelHotkeyRecording(false); };
  }, [label.id, label.name, onClose]);
  return createPortal(
    <div className="label-delete-dialog is-window" role="dialog" aria-modal="true" aria-label={`Shortcut for ${label.name}`}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="attach-preview-card label-delete-card">
        <header className="attach-preview-header"><div className="attach-preview-heading">
          <span className="attach-preview-kicker">Labels</span>
          <strong>Shortcut for \u201c{label.name}\u201d</strong>
        </div></header>
        <p>{note} Delete clears it, Esc cancels. It toggles this label on the open thread.</p>
        <div><button type="button" className="attach-preview-chip" onClick={onClose}>Cancel</button></div>
      </div>
    </div>, document.body);
}
