import { Search, Tag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { colorsEqual, GMAIL_LABEL_PALETTE } from "../labelStorage";
import {
  bindingFromEvent,
  bindingsEqual,
  formatShortcutLabel,
  getBinding,
  setLabelHotkeyRecording,
  SHORTCUTS,
  type ShortcutBinding,
} from "../shortcuts";
import { actions, type AppState } from "../store";
import type { GmailLabel } from "../types";
import { LabelTagIcon } from "./LabelTag";

export function SettingsLabels({ state }: { state: AppState }) {
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [editingID, setEditingID] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [pendingDelete, setPendingDelete] = useState<GmailLabel | null>(null);
  const [recordingID, setRecordingID] = useState<string | null>(null);
  const [colorPickerID, setColorPickerID] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const armedAt = useRef(0);

  const query = filter.trim().toLowerCase();
  const visible = query
    ? state.gmailLabels.filter((label) => label.name.toLowerCase().includes(query))
    : state.gmailLabels;

  const stopRecording = () => {
    setRecordingID(null);
    setLabelHotkeyRecording(false);
  };

  const beginRecording = (label: GmailLabel) => {
    setNote(`Type a shortcut for ${label.name}.`);
    setColorPickerID(null);
    armedAt.current = Date.now();
    setRecordingID(label.id);
    setLabelHotkeyRecording(true);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setPendingDelete(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete]);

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

      if (e.key === "Escape") {
        stopRecording();
        setNote("");
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        actions().clearLabelHotkey(recordingID);
        setNote("Cleared the label shortcut.");
        stopRecording();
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
      await actions().createUserLabel(name);
      setDraft("");
      setNote(`Added “${name}”.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async (label: GmailLabel) => {
    const name = editingName.trim();
    if (!name) return;
    if (name === label.name) {
      setEditingID(null);
      return;
    }
    setBusy(true);
    try {
      await actions().renameUserLabel(label.id, name);
      setEditingID(null);
      setEditingName("");
      setNote(`Renamed to “${name}”.`);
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
      setNote(`Deleted “${label.name}”.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-labels">
      <header className="settings-header">
        <div>
          <h2>Labels</h2>
          <p>Colors and shortcuts stay on this device. Click a chip to bind a key that toggles the label on the open thread.</p>
        </div>
        <div className="settings-header-actions">
          <label className="settings-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={filter}
              placeholder="Filter labels"
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        </div>
      </header>

      <div className="settings-body">
        {visible.length === 0 ? (
          <p className="settings-hint">
            {state.gmailLabels.length === 0 ? "No labels yet." : "No labels match that filter."}
          </p>
        ) : (
          <ul className="label-settings-list">
            {visible.map((label) => {
              const binding = state.labelHotkeys[label.id];
              const listening = recordingID === label.id;
              return (
                <li key={label.id} className="label-settings-row">
                  {editingID === label.id ? (
                    <div className="label-settings-edit">
                      <input
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void saveRename(label);
                          if (e.key === "Escape") setEditingID(null);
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
                          title="Label color"
                          onClick={() => setColorPickerID(colorPickerID === label.id ? null : label.id)}
                        >
                          <LabelTagIcon label={label} size={16} />
                        </button>
                        {colorPickerID === label.id ? (
                          <LabelColorPicker
                            selected={label.color}
                            onPick={(color) => {
                              setColorPickerID(null);
                              void actions().setUserLabelColor(label.id, color ?? null);
                            }}
                            onClose={() => setColorPickerID(null)}
                          />
                        ) : null}
                      </div>
                      <span className="label-settings-name">{label.name}</span>
                      <button
                        className={listening ? "label-shortcut-chip is-listening" : "label-shortcut-chip"}
                        type="button"
                        title="Shortcut that toggles this label on the selected thread"
                        onClick={() => beginRecording(label)}
                      >
                        {listening ? "Type shortcut" : binding ? formatShortcutLabel(binding) : "None"}
                      </button>
                      {binding && !listening ? (
                        <button
                          className="text-btn"
                          type="button"
                          onClick={() => {
                            actions().clearLabelHotkey(label.id);
                            setNote("Cleared the label shortcut.");
                          }}
                        >
                          Clear
                        </button>
                      ) : null}
                      <button
                        className="text-btn"
                        type="button"
                        onClick={() => {
                          setEditingID(label.id);
                          setEditingName(label.name);
                          setNote("");
                        }}
                      >
                        Rename
                      </button>
                      <button className="text-btn label-delete" type="button" onClick={() => setPendingDelete(label)}>
                        Delete
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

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
            disabled={busy}
          />
          <button className="ghost-chip pref-add-action" type="submit" disabled={!draft.trim() || busy}>
            Add
          </button>
        </form>
        {note ? <p className="settings-hint">{note}</p> : null}
      </div>

      {pendingDelete ? (
        <div
          className="label-delete-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="label-delete-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPendingDelete(null);
          }}
        >
          <div className="label-delete-card">
            <strong id="label-delete-title">Delete “{pendingDelete.name}”?</strong>
            <p>The label is removed from every conversation that has it. The mail itself stays.</p>
            <div className="label-delete-actions">
              <button className="label-delete-cancel" type="button" onClick={() => setPendingDelete(null)}>
                Cancel
              </button>
              <button className="label-delete-confirm" type="button" onClick={() => void confirmDelete()}>
                Delete label
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function findAnyShortcutConflict(binding: ShortcutBinding): string | null {
  if (!binding.key) return null;
  for (const def of SHORTCUTS) {
    if (bindingsEqual(getBinding(def.id), binding)) return def.label;
  }
  return null;
}

function LabelColorPicker({
  selected,
  onPick,
  onClose,
}: {
  selected?: GmailLabel["color"];
  onPick: (color: GmailLabel["color"] | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [onClose]);

  return (
    <div ref={ref} className="label-color-picker" role="dialog" aria-label="Label color">
      <button className="text-btn" type="button" onClick={() => onPick(null)}>
        Default
      </button>
      <div className="label-color-grid">
        {GMAIL_LABEL_PALETTE.map((swatch) => {
          const active = colorsEqual(selected, swatch);
          return (
            <button
              key={swatch.backgroundColor}
              className={active ? "label-color-dot is-active" : "label-color-dot"}
              type="button"
              style={{ background: swatch.backgroundColor }}
              title={swatch.backgroundColor}
              onClick={() => onPick(swatch)}
            />
          );
        })}
      </div>
    </div>
  );
}
