import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import {
  findShortcutConflict,
  formatShortcutLabel,
  getBinding,
  resetBindings,
  resetBinding,
  setBinding,
  setShortcutRecording,
  SHORTCUTS,
  bindingFromEvent,
  useShortcutBindings,
  type ShortcutId,
} from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";

export function SettingsShortcuts() {
  useShortcutBindings();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const armedAt = useRef(0);

  const startRecording = (id: ShortcutId) => {
    setConflict(null);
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

      if (e.key === "Escape") {
        if (recording === "cancel") {
          const binding = { key: "escape" };
          const hit = findShortcutConflict(recording, binding);
          if (hit) setConflict(`Already used for “${hit.label}”`);
          else {
            setBinding(recording, binding);
            setRecording(null);
            setConflict(null);
          }
        } else {
          setRecording(null);
          setConflict(null);
        }
        return;
      }

      const binding = bindingFromEvent(e);
      if (!binding) return;

      const hit = findShortcutConflict(recording, binding);
      if (hit) {
        setConflict(`Already used for “${hit.label}”`);
        return;
      }

      setBinding(recording, binding);
      setRecording(null);
      setConflict(null);
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  const filtered = SHORTCUTS.filter((shortcut) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const bindingLabel = formatShortcutLabel(getBinding(shortcut.id)).toLowerCase();
    return (
      shortcut.label.toLowerCase().includes(q) ||
      shortcut.description.toLowerCase().includes(q) ||
      bindingLabel.includes(q)
    );
  });

  return (
    <div className="settings-shortcuts">
      <header className="settings-header">
        <div>
          <h2>Keyboard shortcuts</h2>
          <p>Click a shortcut to rebind it.</p>
        </div>
        <div className="settings-header-actions">
          <button className="text-btn" type="button" onClick={() => resetBindings()}>
            Reset all
          </button>
          <label className="settings-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder="Search shortcuts"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </header>

      <div className="settings-body">
        <div className="shortcut-table">
          <div className="shortcut-table-head">
            <span>Action</span>
            <span>Shortcut</span>
          </div>
          {filtered.length === 0 ? (
            <p className="shortcut-empty">No shortcuts match your search.</p>
          ) : (
            <ul className="shortcut-list">
              {filtered.map((shortcut) => {
                const binding = getBinding(shortcut.id);
                const isDefault = bindingsEqual(binding, shortcut.default);
                const isListening = recording === shortcut.id;
                const rowClass =
                  isListening
                    ? conflict
                      ? "shortcut-row has-conflict is-listening"
                      : "shortcut-row is-listening"
                    : "shortcut-row";

                return (
                  <li key={shortcut.id} className="shortcut-row-wrap">
                    <button
                      className={rowClass}
                      type="button"
                      onClick={() => startRecording(shortcut.id)}
                    >
                      <div className="shortcut-info">
                        <strong>{shortcut.label}</strong>
                        <span>{shortcut.description}</span>
                        {isListening && conflict ? (
                          <span className="shortcut-conflict">{conflict}</span>
                        ) : null}
                      </div>
                      <div className="shortcut-actions">
                        {isListening ? (
                          <span className="shortcut-key-recording">Listening…</span>
                        ) : (
                          <ShortcutKeys binding={binding} />
                        )}
                      </div>
                    </button>
                    {!isDefault ? (
                      <button
                        className="text-btn shortcut-reset"
                        type="button"
                        onClick={() => resetBinding(shortcut.id)}
                        title="Reset to default"
                      >
                        Reset
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function bindingsEqual(
  a: { key: string; meta?: boolean; shift?: boolean; alt?: boolean },
  b: { key: string; meta?: boolean; shift?: boolean; alt?: boolean },
) {
  return (
    a.key === b.key &&
    Boolean(a.meta) === Boolean(b.meta) &&
    Boolean(a.shift) === Boolean(b.shift) &&
    Boolean(a.alt) === Boolean(b.alt)
  );
}
