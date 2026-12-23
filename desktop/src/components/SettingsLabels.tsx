import { Search, Tag } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { colorsEqual, GMAIL_LABEL_PALETTE } from "../labelStorage";
import {
  applyNestedLabelName,
  ensureMissingAncestors,
  labelsForSettingsTree,
  renamedLabelPath,
  type LabelNestApi,
} from "../labelNest";
import { buildLabelTree, flattenLabelTree, labelDisplayPath, labelLeaf } from "../labelTree";
import { settingsFindId } from "../settingsKeyboard";
import { stepPersonItem } from "../personPopoverNav";
import {
  bindingFromEvent,
  findBindingConflict,
  LABEL_HOTKEY_SCOPES,
  setLabelHotkeyRecording,
  type ShortcutBinding,
} from "../shortcuts";
import { actions, type AppState } from "../store";
import { sidebarUserLabels } from "../todo";
import type { GmailLabel } from "../types";
import {
  isUiPreviewEnv,
  labelPreview,
  labelPreviewFocusKey,
  labelPreviewOpener,
  type LabelPreview,
} from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { EmptyState, SurfaceHint } from "./EmptyState";
import { LabelTagIcon } from "./LabelTag";
import { ShortcutKeys } from "./ShortcutHint";

const COLOR_GRID_COLS = 8;

function labelNestApi(): LabelNestApi {
  const store = actions() as ReturnType<typeof actions> & {
    nestUserLabel?: (id: string, nextName: string) => Promise<void>;
  };
  return {
    createUserLabel: (name) => store.createUserLabel(name),
    renameUserLabel: (id, name) => store.renameUserLabel(id, name),
    nestUserLabel: store.nestUserLabel,
  };
}

function labelForPreview(labels: GmailLabel[], preview: LabelPreview): GmailLabel | null {
  if (!labels.length || preview.mode === "off") return null;
  const needle = preview.name.trim().toLowerCase();
  if (!needle) return labels[0];
  return labels.find((label) => label.name.toLowerCase().includes(needle)) ?? labels[0];
}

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

type LabelControl = "color" | "shortcut" | "clear" | "rename" | "delete";

function findAnyShortcutConflict(binding: ShortcutBinding): string | null {
  if (!binding.key) return null;
  return findBindingConflict(binding, LABEL_HOTKEY_SCOPES)?.label ?? null;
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

export function SettingsLabels({ state }: { state: AppState }) {
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [editingID, setEditingID] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [pendingDelete, setPendingDelete] = useState<GmailLabel | null>(null);
  const [recordingID, setRecordingID] = useState<string | null>(null);
  const previewSeed = useRef(isUiPreviewEnv() ? labelPreview() : { mode: "off" as const, name: "", item: "" }).current;
  const seededLabelId = useRef(labelForPreview(state.gmailLabels, previewSeed)?.id ?? null).current;
  const [colorPickerID, setColorPickerID] = useState<string | null>(() =>
    previewSeed.mode === "home" || previewSeed.mode === "focus" ? seededLabelId : null,
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const armedAt = useRef(0);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const swatchRefs = useRef(new Map<string, HTMLButtonElement>());

  const query = filter.trim().toLowerCase();
  const userLabels = sidebarUserLabels(state.gmailLabels);
  const visible = labelsForSettingsTree(userLabels, query);
  const visibleRows = flattenLabelTree(buildLabelTree(visible), new Set());
  const visibleIds = visibleRows.map((row) => row.label.id);

  const stopRecording = () => {
    setRecordingID(null);
    setLabelHotkeyRecording(false);
  };

  const restoreShortcutFocus = (id: string | null) => {
    if (!id) return;
    queueMicrotask(() => focusControl(id, "shortcut"));
  };

  const focusControl = (id: string | undefined, control?: LabelControl) => {
    if (!id) return;
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    const target =
      (control ? row?.querySelector<HTMLElement>(`[data-label-control="${control}"]`) : null) ??
      row?.querySelector<HTMLElement>("[data-label-control='shortcut']") ??
      row?.querySelector<HTMLElement>("[data-label-control]");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  useLayoutEffect(() => {
    if (previewSeed.mode !== "return") return;
    const opener =
      (seededLabelId ? swatchRefs.current.get(seededLabelId) : null) ??
      labelPreviewOpener(document, previewSeed);
    restoreContextMenuFocus(opener);
  }, [previewSeed, seededLabelId]);

  const beginRecording = (label: GmailLabel) => {
    setNote(`Type a shortcut for ${label.name}.`);
    setColorPickerID(null);
    setPendingDelete(null);
    armedAt.current = Date.now();
    setFocusedId(label.id);
    setRecordingID(label.id);
    setLabelHotkeyRecording(true);
    queueMicrotask(() => focusControl(label.id, "shortcut"));
  };

  useEffect(() => {
    if (!editingID) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      setEditingID(null);
      setEditingName("");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editingID]);

  useEffect(() => {
    if (!recordingID) {
      setLabelHotkeyRecording(false);
      return;
    }

    setLabelHotkeyRecording(true);
    armedAt.current = Date.now();

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - armedAt.current < 300) return;

      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        stopRecording();
        setNote("");
        restoreShortcutFocus(recordingID);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        actions().clearLabelHotkey(recordingID);
        setNote("Cleared the label shortcut.");
        stopRecording();
        restoreShortcutFocus(recordingID);
        return;
      }

      const binding = bindingFromEvent(e);
      if (!binding) return;

      const globalHit = findAnyShortcutConflict(binding);
      if (globalHit) {
        setNote(`Already used for “${globalHit}”.`);
        return;
      }

      const displaced = actions().assignLabelHotkey(recordingID, binding);
      setNote(displaced ? `“${displaced}” was cleared because it used that shortcut.` : "");
      stopRecording();
      restoreShortcutFocus(recordingID);
    };

    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      setLabelHotkeyRecording(false);
    };
  }, [recordingID, state.labelHotkeys]);

  const add = async () => {
    const name = draft.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await ensureMissingAncestors(name, state.gmailLabels, (ancestor) => actions().createUserLabel(ancestor));
      await actions().createUserLabel(name);
      setDraft("");
      setNote(`Added “${labelDisplayPath(name)}”.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async (label: GmailLabel) => {
    const leaf = editingName.trim();
    if (!leaf) return;
    const name = renamedLabelPath(label.name, leaf);
    if (name === label.name) {
      setEditingID(null);
      return;
    }
    setBusy(true);
    try {
      await applyNestedLabelName(label.id, name, state.gmailLabels, labelNestApi());
      setEditingID(null);
      setEditingName("");
      setNote(`Renamed to “${labelDisplayPath(name)}”.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const label = pendingDelete;
    setPendingDelete(null);
    setBusy(true);
    try {
      await actions().deleteUserLabel(label.id);
      if (editingID === label.id) {
        setEditingID(null);
        setEditingName("");
      }
      if (focusedId === label.id) setFocusedId(null);
      setNote(`Deleted “${label.name}”.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && filter.trim() && !recordingID && !colorPickerID && !pendingDelete) {
      event.preventDefault();
      event.stopPropagation();
      setFilter("");
      return;
    }
    if (recordingID || colorPickerID || pendingDelete) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    if (target.closest(".label-settings-edit input, .label-add-row input, .settings-search input")) {
      if (
        event.key !== "ArrowDown" &&
        event.key !== "ArrowUp" &&
        event.key !== "Home" &&
        event.key !== "End"
      ) {
        return;
      }
    }

    const inRow = target.closest<HTMLElement>("[data-label-id]");
    const inChrome = Boolean(target.closest(".settings-search, .label-add-row"));
    const control = (target.closest("[data-label-control]") as HTMLElement | null)?.dataset
      .labelControl as LabelControl | undefined;

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (!inRow || editingID) return;
      const controls = Array.from(inRow.querySelectorAll<HTMLElement>("[data-label-control]")).filter(
        (el) => el.offsetParent !== null,
      );
      if (controls.length < 2) return;
      const current = controls.indexOf(target.closest("[data-label-control]") ?? target);
      event.preventDefault();
      event.stopPropagation();
      const next = controls[stepPersonItem(controls.length, current, event.key)];
      next?.focus({ preventScroll: true });
      return;
    }

    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    if (!inRow && !inChrome) return;
    if (!visibleIds.length) return;

    event.preventDefault();
    event.stopPropagation();

    if (!inRow) {
      focusControl(
        event.key === "ArrowUp" || event.key === "End" ? visibleIds[visibleIds.length - 1] : visibleIds[0],
        control,
      );
      return;
    }

    const currentId = inRow.dataset.labelId ?? focusedId;
    const current = currentId ? visibleIds.indexOf(currentId) : -1;
    focusControl(visibleIds[stepPersonItem(visibleIds.length, current, event.key)], control);
  };

  const empty = visible.length === 0;
  const emptyTitle = state.gmailLabels.length === 0 ? "No labels" : "No labels match";

  return (
    <div
      className="settings-labels"
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        if (colorPickerID || pendingDelete || recordingID) return;
        setFocusedId(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Labels</h2>
          <p>
            Colors stay on this device. Click or ↵ a chip to bind a key that toggles the label on the open
            thread.{" "}
            <button type="button" className="settings-cross-link" onClick={() => actions().selectSettingsSection("sidebar")}>
              Choose which labels show in Sidebar →
            </button>
          </p>
        </div>
        <div className="settings-header-actions">
          <label className="settings-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={filter}
              placeholder="Filter labels"
              aria-label="Filter labels"
              onChange={(e) => {
                setFilter(e.target.value);
                setNote("");
              }}
              onFocus={() => setFocusedId(null)}
            />
          </label>
        </div>
      </header>

      <div className="settings-body settings-labels-body">
        <section className="label-settings-well" data-settings-find={settingsFindId("Your labels")}>
          <div className="label-settings-section-head">
            <h3 className="label-settings-kicker">Your labels</h3>
          </div>
          {empty ? (
            <EmptyState
              title={emptyTitle}
              hint={
                query ? (
                  <SurfaceHint label="Clear" onClick={() => setFilter("")} />
                ) : null
              }
            />
          ) : (
              <ul className="label-settings-list">
                {visibleRows.map((row) => {
                  const label = row.label;
                  const binding = state.labelHotkeys[label.id];
                  const listening = recordingID === label.id;
                  const selected = focusedId === label.id;
                  const rowClass = [
                    "label-settings-row",
                    row.depth > 0 ? "is-nested" : "",
                    listening ? "is-listening" : "",
                    selected ? "is-selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <li
                      key={label.id}
                      className={rowClass}
                      data-label-id={label.id}
                      style={{ ["--label-depth" as string]: String(row.depth) }}
                      ref={(el) => {
                        if (el) rowRefs.current.set(label.id, el);
                        else rowRefs.current.delete(label.id);
                      }}
                    >
                      {editingID === label.id ? (
                        <div className="label-settings-edit">
                          <input
                            value={editingName}
                            aria-label={`Rename ${label.name}`}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                e.stopPropagation();
                                void saveRename(label);
                              }
                            }}
                            autoFocus
                          />
                          <button
                            className="text-btn"
                            type="button"
                            disabled={!editingName.trim() || busy}
                            onClick={() => void saveRename(label)}
                          >
                            Save
                          </button>
                          <button
                            className="text-btn"
                            type="button"
                            onClick={() => {
                              setEditingID(null);
                              setEditingName("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="label-settings-swatch-wrap">
                            <button
                              className="label-swatch-btn"
                              type="button"
                              data-label-control="color"
                              data-label-swatch={label.id}
                              data-label-opener=""
                              title="Label color"
                              aria-label={`Color for ${label.name}`}
                              aria-expanded={colorPickerID === label.id}
                              aria-haspopup="dialog"
                              ref={(el) => {
                                if (el) swatchRefs.current.set(label.id, el);
                                else swatchRefs.current.delete(label.id);
                              }}
                              onFocus={() => setFocusedId(label.id)}
                              onClick={() => {
                                setRecordingID(null);
                                setLabelHotkeyRecording(false);
                                setFocusedId(label.id);
                                if (colorPickerID === label.id) {
                                  setColorPickerID(null);
                                  restoreContextMenuFocus(swatchRefs.current.get(label.id) ?? null);
                                  return;
                                }
                                setColorPickerID(label.id);
                              }}
                            >
                              <LabelTagIcon label={label} size={16} />
                            </button>
                            {colorPickerID === label.id ? (
                              <LabelColorPicker
                                selected={label.color}
                                anchorId={label.id}
                                initialKey={
                                  label.id === seededLabelId ? labelPreviewFocusKey(previewSeed) : null
                                }
                                onPick={(color) => {
                                  setColorPickerID(null);
                                  void actions().setUserLabelColor(label.id, color ?? null);
                                  const opener = swatchRefs.current.get(label.id) ?? null;
                                  queueMicrotask(() => restoreContextMenuFocus(opener));
                                }}
                                onClose={(restore) => {
                                  setColorPickerID(null);
                                  const opener = swatchRefs.current.get(label.id) ?? null;
                                  queueMicrotask(() => {
                                    if (restore) restoreContextMenuFocus(opener);
                                    else opener?.focus({ preventScroll: true });
                                  });
                                }}
                              />
                            ) : null}
                          </div>
                          <span className="label-settings-name" title={labelDisplayPath(label.name)}>
                            {labelLeaf(label.name)}
                          </span>
                          <button
                            className={listening ? "label-shortcut-chip is-listening" : "label-shortcut-chip"}
                            type="button"
                            data-label-control="shortcut"
                            aria-pressed={listening}
                            title="Shortcut that toggles this label on the selected thread"
                            onFocus={() => setFocusedId(label.id)}
                            onClick={() => beginRecording(label)}
                          >
                            {listening ? (
                              <span className="shortcut-listening-pill">Listening</span>
                            ) : (
                              <ShortcutKeys binding={binding ?? { key: "" }} />
                            )}
                          </button>
                          {binding && !listening ? (
                            <button
                              className="text-btn label-shortcut-clear"
                              type="button"
                              data-label-control="clear"
                              onFocus={() => setFocusedId(label.id)}
                              onClick={() => {
                                actions().clearLabelHotkey(label.id);
                                setNote("Cleared the label shortcut.");
                                setFocusedId(label.id);
                                queueMicrotask(() => focusControl(label.id, "shortcut"));
                              }}
                              title="Clear shortcut"
                            >
                              Clear
                            </button>
                          ) : null}
                          <button
                            className="text-btn"
                            type="button"
                            data-label-control="rename"
                            onFocus={() => setFocusedId(label.id)}
                            onClick={() => {
                              setColorPickerID(null);
                              stopRecording();
                              setEditingID(label.id);
                              setEditingName(labelLeaf(label.name));
                              setNote("");
                              setFocusedId(label.id);
                            }}
                          >
                            Rename
                          </button>
                          <button
                            className="text-btn label-delete"
                            type="button"
                            data-label-control="delete"
                            onFocus={() => setFocusedId(label.id)}
                            onClick={() => {
                              setColorPickerID(null);
                              stopRecording();
                              setPendingDelete(label);
                              setFocusedId(label.id);
                            }}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
          )}
        </section>

        <form
          className="label-add-row"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Tag size={14} strokeWidth={1.75} aria-hidden />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="New label"
            aria-label="New label"
            disabled={busy}
            onFocus={() => setFocusedId(null)}
          />
          <button className="ghost-chip pref-add-action" type="submit" disabled={!draft.trim() || busy}>
            Add
          </button>
        </form>
        {note ? <p className="label-settings-note">{note}</p> : null}
      </div>

      {pendingDelete ? (
        <LabelDeleteDialog
          label={pendingDelete}
          onCancel={() => {
            const id = pendingDelete.id;
            setPendingDelete(null);
            queueMicrotask(() => focusControl(id, "delete"));
          }}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </div>
  );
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
        <p className="label-delete-copy">
          The label is removed from every conversation that has it. The mail itself stays.
        </p>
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

function LabelColorPicker({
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
    if (!picker || !anchor) return;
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
