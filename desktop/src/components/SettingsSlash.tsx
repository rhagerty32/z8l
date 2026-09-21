import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { editorPlainText } from "../editorSettings";
import { stepPersonItem } from "../personPopoverNav";
import {
  htmlToPreview,
  normalizedTrigger,
  SLASH_RESERVED,
  snippetSlash,
  upsertSlashSnippet,
  removeSlashSnippet,
  useSlashSnippets,
  type SlashSnippet,
} from "../slashCommands";
import type { ShortcutBinding } from "../shortcuts";
import { Composer } from "./Composer";
import { EmptyState } from "./EmptyState";
import { ShortcutKeys } from "./ShortcutHint";

const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };

type SnippetControl = "edit" | "delete";

const BUILTINS: { command: string; detail: string }[] = [
  { command: "/quote @name", detail: "Insert that person’s last message as a quote" },
  { command: "/unquote", detail: "Remove quoted blocks from the draft" },
  { command: "/solo @name", detail: "Reply only to that person" },
  { command: "/all", detail: "Reply to everyone in the thread" },
  { command: "/label name", detail: "Queue a Gmail label to apply on send" },
  { command: "/draft", detail: "Write a reply with Apple Intelligence" },
];

export function SettingsSlash() {
  const snippets = useSlashSnippets();
  const [trigger, setTrigger] = useState("");
  const [bodyHTML, setBodyHTML] = useState("");
  const [editingID, setEditingID] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const snippetIds = snippets.map((snippet) => snippet.id);

  const name = normalizedTrigger(trigger);
  const canSave = Boolean(name) && editorPlainText(bodyHTML).length > 0;

  const reset = () => {
    setEditingID(null);
    setTrigger("");
    setBodyHTML("");
  };

  const focusControl = (id: string | undefined, control?: SnippetControl) => {
    if (!id) return;
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    const target =
      (control ? row?.querySelector<HTMLElement>(`[data-snippet-control="${control}"]`) : null) ??
      row?.querySelector<HTMLElement>("[data-snippet-control='edit']");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const selectForEdit = (snippet: SlashSnippet) => {
    setEditingID(snippet.id);
    setFocusedId(snippet.id);
    setTrigger(snippet.trigger);
    setBodyHTML(snippet.html);
    setNote("");
  };

  const save = () => {
    if (!name) return;
    if (SLASH_RESERVED.has(name)) {
      setNote(`/${name} is a built-in command.`);
      return;
    }
    const result = upsertSlashSnippet({
      id: editingID ?? crypto.randomUUID(),
      trigger: name,
      html: bodyHTML,
    });
    if (!result.ok) {
      setNote(result.note);
      return;
    }
    reset();
    setNote(`Saved ${snippetSlash(result.snippet)}.`);
    setFocusedId(result.snippet.id);
    queueMicrotask(() => focusControl(result.snippet.id, "edit"));
  };

  const removeSnippet = (snippet: SlashSnippet) => {
    const index = snippetIds.indexOf(snippet.id);
    if (editingID === snippet.id) reset();
    if (focusedId === snippet.id) setFocusedId(null);
    removeSlashSnippet(snippet.id);
    const remaining = snippetIds.filter((id) => id !== snippet.id);
    const next = remaining[Math.min(index, remaining.length - 1)];
    if (next) queueMicrotask(() => focusControl(next, "edit"));
  };

  useEffect(() => {
    if (!editingID) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const restoreId = editingID;
      reset();
      setNote("");
      queueMicrotask(() => focusControl(restoreId, "edit"));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editingID]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-snippet-id]");
    if (!inRow) return;
    if (!snippetIds.length) return;

    const control = (target.closest("[data-snippet-control]") as HTMLElement | null)?.dataset
      .snippetControl as SnippetControl | undefined;

    event.preventDefault();
    event.stopPropagation();

    const currentId = inRow.dataset.snippetId ?? focusedId;
    const current = currentId ? snippetIds.indexOf(currentId) : -1;
    focusControl(snippetIds[stepPersonItem(snippetIds.length, current, event.key)], control);
  };

  const empty = snippets.length === 0;

  return (
    <div
      className={editingID ? "settings-slash slash-settings is-editing" : "settings-slash slash-settings"}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocusedId(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Slash commands</h2>
          <p>Type / in the composer. Built-ins stay reserved; snippets insert custom HTML.</p>
        </div>
      </header>
      <div className="settings-body settings-slash-body">
        <div className="slash-settings-well">
          <section className="slash-settings-section">
            <div className="slash-settings-section-head">
              <span className="slash-settings-kicker">Built-in commands</span>
              <span className="slash-settings-note">These triggers can’t be used for snippets.</span>
            </div>
            <ul className="slash-builtin-list">
              {BUILTINS.map((item) => (
                <li key={item.command} className="slash-builtin-row">
                  <code className="slash-builtin-chip">{item.command}</code>
                  <span>{item.detail}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {empty ? (
          <EmptyState
            well
            compact
            align="start"
            icon="compose"
            kicker="Snippets"
            title="No custom snippets"
            detail="Add one below. The word after / inserts custom HTML in the composer."
          />
        ) : (
          <div className="slash-settings-well">
            <section className="slash-settings-section">
              <div className="slash-settings-section-head">
                <span className="slash-settings-kicker">Snippets</span>
                <span className="slash-settings-note">Custom HTML inserted when you type the trigger.</span>
              </div>
              <ul className="slash-snippet-list">
                {snippets.map((snippet) => {
                  const selected = focusedId === snippet.id;
                  const active = editingID === snippet.id;
                  const rowClass = [
                    "slash-snippet-row",
                    selected ? "is-selected" : "",
                    active ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <li
                      key={snippet.id}
                      className={rowClass}
                      data-snippet-id={snippet.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(snippet.id, el);
                        else rowRefs.current.delete(snippet.id);
                      }}
                    >
                      <button
                        type="button"
                        className="slash-snippet-main"
                        data-snippet-control="edit"
                        aria-pressed={active}
                        aria-label={`Edit ${snippetSlash(snippet)}`}
                        onFocus={() => setFocusedId(snippet.id)}
                        onClick={() => selectForEdit(snippet)}
                      >
                        <code className="slash-snippet-chip">{snippetSlash(snippet)}</code>
                        <span className="slash-snippet-preview">{htmlToPreview(snippet.html, 72)}</span>
                      </button>
                      <button
                        type="button"
                        className="text-btn slash-snippet-delete"
                        data-snippet-control="delete"
                        aria-label={`Delete ${snippetSlash(snippet)}`}
                        onFocus={() => setFocusedId(snippet.id)}
                        onClick={() => removeSnippet(snippet)}
                      >
                        Delete
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}

        <div className="slash-settings-well slash-snippet-editor">
          <section className="slash-settings-section">
            <div className="slash-settings-section-head">
              <span className="slash-settings-kicker">{editingID ? "Edit snippet" : "New snippet"}</span>
              <span className="slash-settings-note">
                The word after /. Merge tags like {"{{First Name}}"} fill from the To person. Missing values
                highlight when the snippet runs.
              </span>
            </div>
            <label className="slash-trigger-field">
              Trigger
              <span className="slash-trigger-input">
                <span aria-hidden>/</span>
                <input
                  className="settings-text-input"
                  value={trigger}
                  aria-label="Snippet trigger"
                  onChange={(e) => setTrigger(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      save();
                    }
                  }}
                  placeholder="intro"
                />
              </span>
            </label>
            <Composer
              placeholder="Snippet body…"
              value={bodyHTML}
              onChange={setBodyHTML}
              onSend={save}
              slashEnabled={false}
              showsSend={false}
              showsMergeTagBar
            />
            <div className="slash-editor-actions">
              <button className="primary-chip" type="button" disabled={!canSave} onClick={save}>
                {editingID ? "Save snippet" : "Add snippet"}
              </button>
              {editingID ? (
                <button
                  className="ghost-chip"
                  type="button"
                  onClick={() => {
                    const restoreId = editingID;
                    reset();
                    setNote("");
                    queueMicrotask(() => focusControl(restoreId, "edit"));
                  }}
                >
                  Cancel
                </button>
              ) : null}
              {note ? <span className="slash-settings-status">{note}</span> : null}
            </div>
          </section>
        </div>
      </div>
      <footer className="shortcut-hints">
        <span>
          click or
          <ShortcutKeys binding={ENTER_BINDING} />
          to edit
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          cancel
        </span>
        <span>
          <ShortcutKeys binding={UP_BINDING} />
          <ShortcutKeys binding={DOWN_BINDING} />
          move
        </span>
        <span>
          <ShortcutKeys binding={TAB_BINDING} />
          cycle
        </span>
      </footer>
    </div>
  );
}
