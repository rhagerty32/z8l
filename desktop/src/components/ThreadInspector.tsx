import { useRef, useState } from "react";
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
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { normalizeEmail } from "../teamAlignment";
import type { Attachment, Conversation, Message, Person } from "../types";
import { AttachmentView, filesInMessages } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";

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
        <PanelResizeHandle panel="inspector" edge="start" />
        <strong>No conversation</strong>
        <span>People and files for the open thread show up here.</span>
      </aside>
    );
  }

  const people = conversation.participantEmails.map((email) => personFor(state, email));
  const threadMessages = state.messages[conversation.id] ?? [];
  const files = filesInMessages(threadMessages);
  const labels = state.gmailLabels;
  const applied = new Set(conversation.userLabelIDs ?? []);
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);

  return (
    <aside className="inspector-pane">
      <PanelResizeHandle panel="inspector" edge="start" />
      <div className="inspector-scroll">
        <div className="inspector-section-label">People</div>
        {people.map((person) => (
          <InspectorPersonRow
            key={person.email}
            person={person}
            isSelf={normalizeEmail(person.email) === normalizeEmail(state.account?.email ?? "")}
            files={files.filter(({ message }) => normalizeEmail(message.from) === normalizeEmail(person.email))}
          />
        ))}
        <button
          className="inspector-text-btn"
          type="button"
          onClick={() => setThreadMuted(conversation.id, !muted)}
        >
          {muted ? "Unmute thread" : "Mute thread"}
        </button>
        {waiting ? (
          <button
            className="inspector-text-btn"
            type="button"
            onClick={() => actions().toggleWaitingDismiss(conversation.id)}
          >
            {waitingDismissLabel(waiting)}
          </button>
        ) : null}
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
        <div className="inspector-section-label">Files</div>
        {files.length === 0 ? (
          <p className="inspector-empty">No files in this thread.</p>
        ) : (
          files.map(({ file, message }) => (
            <InspectorFileRow
              key={file.id}
              file={file}
              message={message}
              senderName={personFor(state, message.from).name}
            />
          ))
        )}
      </div>
    </aside>
  );
}

function InspectorPersonRow({
  person,
  isSelf,
  files,
}: {
  person: Person;
  isSelf: boolean;
  files: { file: Attachment; message: Message }[];
}) {
  const prefs = useAppPrefs();
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(person.name);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const exact = prefs.mutedSenders.includes(normalizeEmail(person.email));
  const muted = isSenderMuted(person.email);

  const openProfile = () => {
    const rect = profileAnchorRect(avatarRef.current);
    if (!rect) return;
    setProfileAnchor(rect);
    setShowingProfile(true);
  };

  return (
    <div className="inspector-person">
      <div ref={avatarRef}>
        <Avatar
          person={person}
          size={28}
          onClick={openProfile}
          title={isSelf ? "You" : `Profile · ${person.name}`}
        />
      </div>
      {showingProfile && profileAnchor ? (
        <PersonProfilePopover
          person={person}
          isSelf={isSelf}
          align="end"
          anchor={profileAnchor}
          files={files}
          onClose={() => setShowingProfile(false)}
        />
      ) : null}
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
            className="inspector-person-name"
            title={isSelf ? "You" : "Click for profile · Double-click to edit name"}
            onClick={openProfile}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (isSelf) return;
              setShowingProfile(false);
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

function InspectorFileRow({
  file,
  message,
  senderName,
}: {
  file: Attachment;
  message: Message;
  senderName: string;
}) {
  return (
    <div className="inspector-file">
      <AttachmentView
        attachment={file}
        message={message}
        layout="rail"
        senderName={senderName}
      />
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
