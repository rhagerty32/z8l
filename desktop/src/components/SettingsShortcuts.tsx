import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import {
  SHORTCUT_SECTIONS,
  SHORTCUTS,
  assignBinding,
  bindingFromEvent,
  bindingsEqual,
  findShortcutConflict,
  formatShortcutLabel,
  getBinding,
  resetBinding,
  resetBindings,
  setShortcutRecording,
  useShortcutBindings,
  type ShortcutId,
} from "../shortcuts";
import { useAppPrefs } from "../appPrefs";
import { shortcutNavLabel } from "../inboxSort";
import { ShortcutKeys } from "./ShortcutHint";

export function SettingsShortcuts() {
  useShortcutBindings();
  const prefs = useAppPrefs();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const armedAt = useRef(0);

  const startRecording = (id: ShortcutId) => {
    setNote(`Type a shortcut for ${SHORTCUTS.find((item) => item.id === id)?.label ?? "this action"}.`);
    setShortcutRecording(id);
    armedAt.current = Date.now();
    setRecording(id);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  useEffect(() => {
    if (!recording) {
      setShortcutRecording(null);
      return;
    }

    setShortcutRecording(recording);
    armedAt.current = Date.now();

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (Date.now() - armedAt.current < 300) return;

      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (recording === "cancel") {
          const binding = { key: "escape" };
          const displaced = assignBinding(recording, binding);
          setNote(
            displaced ? `${displaced.label} was cleared because it used ${formatShortcutLabel(binding)}.` : "",
          );
        }
        setRecording(null);
        return;
      }

      if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const def = SHORTCUTS.find((item) => item.id === recording);
        resetBinding(recording);
        setNote(def ? `Restored the default for ${def.label}.` : "");
        setRecording(null);
        return;
      }

      const binding = bindingFromEvent(e);
      if (!binding) return;

      const displaced = assignBinding(recording, binding);
      setNote(
        displaced ? `${displaced.label} was cleared because it used ${formatShortcutLabel(binding)}.` : "",
      );
      setRecording(null);
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  const matchesQuery = (id: ShortcutId, label: string, description: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const bindingLabel = formatShortcutLabel(getBinding(id)).toLowerCase();
    return label.toLowerCase().includes(q) || description.toLowerCase().includes(q) || bindingLabel.includes(q);
  };

  return (
    <div className="settings-shortcuts">
      <header className="settings-header">
        <div>
          <h2>Keyboard shortcuts</h2>
          <p>Click a shortcut to record a new one. Escape cancels. Delete restores the default.</p>
        </div>
        <div className="settings-header-actions">
          <button
            className="text-btn"
            type="button"
            onClick={() => {
              resetBindings();
              setNote("Restored the default email shortcuts.");
              setRecording(null);
            }}
          >
            Restore Defaults
          </button>
          <label className="settings-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder="Filter hotkeys"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </header>

      <div className="settings-body">
        {SHORTCUT_SECTIONS.map((section) => {
          const actions = SHORTCUTS.filter((shortcut) => {
            if (!prefs.waitingEnabled && (shortcut.id === "navWaiting" || shortcut.id === "dismissWaiting")) {
              return false;
            }
            const label = shortcutNavLabel(shortcut.id, prefs.inboxSortMode) ?? shortcut.label;
            return shortcut.section === section.id && matchesQuery(shortcut.id, label, shortcut.description);
          });
          if (actions.length === 0) return null;
          return (
            <div key={section.id} className="settings-field shortcut-section">
              <div className="settings-field-label">
                <strong>{section.title}</strong>
                {section.id === "composer" ? (
                  <span>
                    Return sends from the composer; Shift+Return inserts a newline unless you change those
                    bindings.
                  </span>
                ) : null}
              </div>
              <ul className="shortcut-list">
                {actions.map((shortcut) => {
                  const binding = getBinding(shortcut.id);
                  const isDefault = bindingsEqual(binding, shortcut.default);
                  const isListening = recording === shortcut.id;
                  const conflict = findShortcutConflict(shortcut.id, binding);
                  const rowClass = [
                    "shortcut-row",
                    isListening ? "is-listening" : "",
                    conflict ? "has-conflict" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <li key={shortcut.id} className="shortcut-row-wrap">
                      <button className={rowClass} type="button" onClick={() => startRecording(shortcut.id)}>
                        <div className="shortcut-info">
                          <strong>{shortcutNavLabel(shortcut.id, prefs.inboxSortMode) ?? shortcut.label}</strong>
                          <span>{shortcut.description}</span>
                          {conflict ? (
                            <span className="shortcut-conflict">Conflicts with {conflict.label}</span>
                          ) : !isDefault && binding.key ? (
                            <span className="shortcut-custom">Custom</span>
                          ) : null}
                        </div>
                        <div className="shortcut-actions">
                          {isListening ? (
                            <span className="shortcut-key-recording">Type shortcut</span>
                          ) : (
                            <ShortcutKeys binding={binding} />
                          )}
                        </div>
                      </button>
                      {!isDefault ? (
                        <button
                          className="text-btn shortcut-reset"
                          type="button"
                          onClick={() => {
                            resetBinding(shortcut.id);
                            setNote(`Restored the default for ${shortcut.label}.`);
                          }}
                          title="Restore default"
                        >
                          Reset
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {note ? <p className="pref-note">{note}</p> : null}
      </div>
    </div>
  );
}
