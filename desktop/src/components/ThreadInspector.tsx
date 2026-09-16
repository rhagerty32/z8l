import { useRef, useState } from "react";
import {
  isThreadMuted,
  setThreadMuted,
} from "../appPrefs";
import { labelSwatch } from "../labelStorage";
import { initialsFrom } from "../person";
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { normalizeEmail } from "../teamAlignment";
import type { Attachment, Conversation, Message, Person } from "../types";
import { AttachmentView, filesInMessages } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { EmptyState } from "./EmptyState";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";

export function ThreadInspector({
  state,
  conversation,
  open,
}: {
  state: AppState;
  conversation: Conversation | null;
  open: boolean;
}) {
  const paneProps = {
    "aria-hidden": !open,
    inert: !open || undefined,
  } as const;

  if (!conversation || state.composing) {
    return (
      <aside className="inspector-pane inspector-vacant" {...paneProps}>
        <PanelResizeHandle panel="inspector" edge="start" />
        <EmptyState
          well
          align="start"
          icon="inspector"
          kicker="Inspector"
          title="Nothing to inspect"
          detail="Open a thread to see people, labels, and files."
        />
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
    <aside className="inspector-pane" {...paneProps}>
      <PanelResizeHandle panel="inspector" edge="start" />
      <div className="inspector-scroll">
        <section className="inspector-well">
          <div className="inspector-kicker">People</div>
          {people.map((person) => (
            <InspectorPersonRow
              key={person.email}
              person={person}
              isSelf={normalizeEmail(person.email) === normalizeEmail(state.account?.email ?? "")}
              files={files.filter(({ message }) => normalizeEmail(message.from) === normalizeEmail(person.email))}
            />
          ))}
          {muted || waiting ? (
            <div className="inspector-actions">
              <button
                className="ghost-chip inspector-chip"
                type="button"
                onClick={() => setThreadMuted(conversation.id, !muted)}
              >
                {muted ? "Unmute thread" : "Mute thread"}
              </button>
              {waiting ? (
                <button
                  className="ghost-chip inspector-chip"
                  type="button"
                  onClick={() => actions().toggleWaitingDismiss(conversation.id)}
                >
                  {waitingDismissLabel(waiting)}
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
        {labels.length > 0 ? (
          <section className="inspector-well">
            <div className="inspector-kicker">Labels</div>
            <div className="inspector-label-list">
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
            </div>
          </section>
        ) : null}
        <section className="inspector-well">
          <div className="inspector-kicker">Files</div>
          {files.length === 0 ? (
            <EmptyState
              compact
              align="start"
              icon="paperclip"
              title="No files"
              detail="Attachments in this thread appear here."
            />
          ) : (
            <div className="inspector-file-list">
              {files.map(({ file, message }) => (
                <InspectorFileRow
                  key={file.id}
                  file={file}
                  message={message}
                  senderName={personFor(state, message.from).name}
                />
              ))}
            </div>
          )}
        </section>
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
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(person.name);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);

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
          size={26}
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
    <AttachmentView
      attachment={file}
      message={message}
      layout="rail"
      senderName={senderName}
    />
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
