import { useState } from "react";
import {
  addMutedSender,
  isSenderMuted,
  isThreadMuted,
  removeMutedSender,
  setThreadMuted,
  useAppPrefs,
} from "../appPrefs";
import { labelSwatch } from "../labelStorage";
import { initialsFrom } from "../person";
import { actions, type AppState } from "../store";
import { normalizeEmail } from "../teamAlignment";
import type { Attachment, Conversation, Message, Person } from "../types";
import { AttachmentView, isGmailRemoteAttachment } from "./AttachmentViews";
import { Avatar } from "./Avatar";

export function ThreadInspector({
  state,
  conversation,
}: {
  state: AppState;
  conversation: Conversation | null;
}) {
  if (!conversation || state.composing) {
    return (
      <aside className="inspector-pane empty-thread">
        <strong>No conversation</strong>
        <span>People and files for the open thread show up here.</span>
      </aside>
    );
  }

  const people = conversation.participantEmails.map((email) => personFor(state, email));
  const files = (state.messages[conversation.id] ?? []).flatMap((message) =>
    message.attachments.map((file) => ({ file, message })),
  );
  const labels = state.gmailLabels;
  const applied = new Set(conversation.userLabelIDs ?? []);
  const muted = isThreadMuted(conversation.id);

  return (
    <aside className="inspector-pane">
      <div className="inspector-scroll">
        <div className="inspector-section-label">People</div>
        {people.map((person) => (
          <InspectorPersonRow
            key={person.email}
            person={person}
            isSelf={normalizeEmail(person.email) === normalizeEmail(state.account?.email ?? "")}
          />
        ))}
        <button
          className="inspector-text-btn"
          type="button"
          onClick={() => setThreadMuted(conversation.id, !muted)}
        >
          {muted ? "Unmute thread" : "Mute thread"}
        </button>
        {labels.length > 0 ? (
          <>
            <div className="inspector-section-label">Labels</div>
            {labels.map((label) => (
              <label key={label.id} className="inspector-label-row">
                <input
                  type="checkbox"
                  checked={applied.has(label.id)}
                  onChange={() => actions().toggleUserLabel(label.id, conversation.id)}
                />
                <span className="inspector-label-swatch" style={{ background: labelSwatch(label) }} />
                <span>{label.name}</span>
              </label>
            ))}
          </>
        ) : null}
        {files.length > 0 ? (
          <>
            <div className="inspector-section-label">Files</div>
            {files.map(({ file, message }) => (
              <InspectorFileRow key={file.id} file={file} message={message} />
            ))}
          </>
        ) : null}
      </div>
    </aside>
  );
}

function InspectorPersonRow({ person, isSelf }: { person: Person; isSelf: boolean }) {
  const prefs = useAppPrefs();
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(person.name);
  const exact = prefs.mutedSenders.includes(normalizeEmail(person.email));
  const muted = isSenderMuted(person.email);

  return (
    <div className="inspector-person">
      <Avatar person={person} size={28} />
      <div className="inspector-person-copy">
        {renaming && !isSelf ? (
          <input
            className="name-rename"
            value={nameDraft}
            autoFocus
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              actions().renamePerson(person.email, nameDraft);
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                actions().renamePerson(person.email, nameDraft);
                setRenaming(false);
              }
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <strong
            title={isSelf ? "You" : "Double-click to edit name"}
            onDoubleClick={() => {
              if (isSelf) return;
              setNameDraft(person.name);
              setRenaming(true);
            }}
          >
            {isSelf ? "You" : person.name}
          </strong>
        )}
        <span className="inspector-email">{person.email}</span>
        {person.title || person.company ? (
          <span className="inspector-meta">{[person.title, person.company].filter(Boolean).join(" · ")}</span>
        ) : null}
      </div>
      {isSelf ? null : (
        <button
          className="inspector-text-btn"
          type="button"
          disabled={muted && !exact}
          title={muted && !exact ? "Muted by a domain rule in Settings" : "Mute notifications from this sender"}
          onClick={() => {
            if (exact) removeMutedSender(normalizeEmail(person.email));
            else addMutedSender(person.email);
          }}
        >
          {exact ? "Unmute" : "Mute"}
        </button>
      )}
    </div>
  );
}

function InspectorFileRow({ file, message }: { file: Attachment; message: Message }) {
  return (
    <div className="inspector-file">
      <AttachmentView attachment={file} message={message} />
      {isGmailRemoteAttachment(file) ? <em className="inspector-file-hint">Filename only</em> : null}
    </div>
  );
}

function personFor(state: AppState, email: string): Person {
  const key = normalizeEmail(email);
  const found = state.people[key] ?? state.people[email];
  if (found) return found;
  return {
    name: email,
    email,
    initials: initialsFrom(email),
    color: "gray",
  };
}
