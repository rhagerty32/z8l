import { useState } from "react";
import { editorPlainText } from "../editorSettings";
import {
  htmlToPreview,
  normalizedTrigger,
  SLASH_RESERVED,
  snippetSlash,
  upsertSlashSnippet,
  removeSlashSnippet,
  useSlashSnippets,
} from "../slashCommands";
import { Composer } from "./Composer";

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
  const [note, setNote] = useState("");

  const name = normalizedTrigger(trigger);
  const canSave = Boolean(name) && editorPlainText(bodyHTML).length > 0;

  const reset = () => {
    setEditingID(null);
    setTrigger("");
    setBodyHTML("");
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
  };

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Slash commands</h2>
          <p>Type / in the composer. Built-ins stay reserved; snippets insert custom HTML.</p>
        </div>
      </header>
      <div className="settings-body slash-settings settings-slash-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Built-in</strong>
            <span>These triggers can’t be used for snippets.</span>
          </div>
          <div className="slash-builtin-list">
            {BUILTINS.map((item) => (
              <div key={item.command} className="slash-builtin-row">
                <code>{item.command}</code>
                <span>{item.detail}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Snippets</strong>
            <span>Custom HTML inserted when you type the trigger.</span>
          </div>
          {snippets.length === 0 ? (
            <div className="slash-empty-well">
              <p className="pref-empty">No custom snippets.</p>
            </div>
          ) : (
            <div className="slash-snippet-list">
              {snippets.map((snippet) => (
                <button
                  key={snippet.id}
                  type="button"
                  className={editingID === snippet.id ? "slash-snippet-row is-active" : "slash-snippet-row"}
                  onClick={() => {
                    setEditingID(snippet.id);
                    setTrigger(snippet.trigger);
                    setBodyHTML(snippet.html);
                    setNote("");
                  }}
                >
                  <strong>{snippetSlash(snippet)}</strong>
                  <span>{htmlToPreview(snippet.html, 72)}</span>
                  <span
                    className="slash-snippet-delete"
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (editingID === snippet.id) reset();
                      removeSlashSnippet(snippet.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (editingID === snippet.id) reset();
                      removeSlashSnippet(snippet.id);
                    }}
                  >
                    Delete
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="settings-field slash-snippet-editor">
          <div className="settings-field-label">
            <strong>{editingID ? "Edit snippet" : "New snippet"}</strong>
            <span>
              The word after /. Merge tags like {"{{First Name}}"} fill from the To person. Missing values highlight
              when the snippet runs.
            </span>
          </div>
          <label className="slash-trigger-field">
            Trigger
            <span className="slash-trigger-input">
              <span aria-hidden>/</span>
              <input
                className="settings-text-input"
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") save();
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
              <button className="ghost-chip" type="button" onClick={reset}>
                Cancel
              </button>
            ) : null}
            {note ? <span className="sig-note">{note}</span> : null}
          </div>
        </div>
      </div>
    </>
  );
}
