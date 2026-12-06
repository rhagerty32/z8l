import { Info } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { conversationTitle } from "../format";
import { closeRenameDialog, getRenameDialog, subscribeRenameDialog } from "../renameDialog";
import { actions, useAppState } from "../store";

export function RenameThreadDialog() {
  const request = useSyncExternalStore(subscribeRenameDialog, getRenameDialog, getRenameDialog);
  if (!request) return null;
  return createPortal(<RenameThreadFrame key={request.token} id={request.id} />, document.body);
}

function RenameThreadFrame({ id }: { id: string }) {
  const state = useAppState();
  const conversation = state.conversations.find((item) => item.id === id) ?? null;
  const inputRef = useRef<HTMLInputElement>(null);
  const self = new Set(
    [state.account?.email, state.google?.email].filter((email): email is string => Boolean(email)).map((email) => email.toLowerCase()),
  );
  const current = conversation ? conversationTitle(conversation, state.people, self) : "";
  const subject = conversation?.subject.trim() ?? "";
  const [draft, setDraft] = useState(current);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    if (!conversation) closeRenameDialog();
  }, [conversation]);

  if (!conversation) return null;

  const save = () => {
    actions().renameConversation(id, draft);
    closeRenameDialog();
  };

  return (
    <div
      className="rename-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRenameDialog();
      }}
    >
      <form
        className="rename-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-dialog-title"
        aria-describedby="rename-dialog-note"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            closeRenameDialog();
          }
        }}
      >
        <h2 id="rename-dialog-title">Rename</h2>
        <input
          ref={inputRef}
          className="rename-dialog-input"
          value={draft}
          aria-label="Thread name"
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="rename-dialog-note" id="rename-dialog-note">
          <Info size={14} strokeWidth={1.75} aria-hidden />
          <p>
            Only you see this name, in z8l on this computer. It shows in your list and in the reading pane.
            {subject
              ? ` Gmail and everyone else still see “${subject}”, and replies keep that subject.`
              : " Gmail and everyone else still see the original subject, and replies keep it."}{" "}
            Clear the name to go back to the subject.
          </p>
        </div>
        <div className="rename-dialog-actions">
          <button type="button" className="rename-dialog-secondary" onClick={() => closeRenameDialog()}>
            Cancel
          </button>
          <button type="submit" className="rename-dialog-primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
