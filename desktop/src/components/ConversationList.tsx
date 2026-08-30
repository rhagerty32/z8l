import { useEffect, useRef, useState } from "react";
import { toggleInspector, useAppPrefs } from "../appPrefs";
import { accountPerson, conversationTitle, personForEmail, relativeListTime, snippet } from "../format";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { actions, listedConversations, userLabelsOn, type AppState } from "../store";
import type { Conversation, Person } from "../types";
import { PinnedAvatarCluster } from "./Avatar";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { ContextMenu } from "./ContextMenu";
import { ConversationLabelMarks } from "./LabelTag";

type Menu = { id: string; x: number; y: number };

export function ConversationList({ state, onSearch }: { state: AppState; onSearch: () => void }) {
  const prefs = useAppPrefs();
  const listed = listedConversations(state);
  const pinned = listed.filter((c) => c.pinnedAt);
  const rest = listed.filter((c) => !c.pinnedAt);
  const title = listTitle(state);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [renamingID, setRenamingID] = useState<string | null>(null);
  const inspectorShortcut = formatShortcutLabel(getBinding("toggleInspector"));
  const searchShortcut = formatShortcutLabel(getBinding("focusSearch"));

  return (
    <section className="list-pane">
      <header className="list-header">
        <div className="list-header-leading">
          <div className="list-title">{title}</div>
          <button
            className="icon-btn"
            type="button"
            title={searchShortcut ? `Search (${searchShortcut})` : "Search"}
            aria-label="Search"
            onClick={onSearch}
          >
            <Icon name="search" />
          </button>
        </div>
        <div className="list-header-actions">
          <button
            className="icon-btn"
            type="button"
            title={prefs.inspectorOpen ? `Hide inspector (${inspectorShortcut})` : `Show inspector (${inspectorShortcut})`}
            aria-label={prefs.inspectorOpen ? "Hide inspector" : "Show inspector"}
            aria-pressed={prefs.inspectorOpen}
            onClick={() => toggleInspector()}
          >
            <Icon name="inspector" />
          </button>
          <button className="icon-btn" type="button" title="New message (⌘N)" onClick={() => actions().beginCompose()}>
            <Icon name="compose" />
          </button>
        </div>
      </header>
      <div className="list-scroll">
        {listed.length === 0 ? (
          <div className="empty">
            <strong>No conversations</strong>
            <span>{emptyCopy(state)}</span>
            {state.dataMode === "real" && !state.google ? (
              <button className="ghost-chip empty-connect" type="button" onClick={() => actions().openSettings("accounts")}>
                Open Accounts
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {pinned.length > 0 ? (
              <div className="pin-grid">
                {pinned.map((c) => (
                  <PinCell
                    key={c.id}
                    state={state}
                    conversation={c}
                    renaming={renamingID === c.id}
                    onBeginRename={() => setRenamingID(c.id)}
                    onRenameEnd={() => setRenamingID(null)}
                    onMenu={(x, y) => setMenu({ id: c.id, x, y })}
                  />
                ))}
              </div>
            ) : null}
            {rest.map((c) => (
              <ConversationRow
                key={c.id}
                state={state}
                conversation={c}
                renaming={renamingID === c.id}
                onBeginRename={() => setRenamingID(c.id)}
                onRenameEnd={() => setRenamingID(null)}
                onMenu={(x, y) => setMenu({ id: c.id, x, y })}
              />
            ))}
          </>
        )}
      </div>
      {menu ? (
        (() => {
          const conversation =
            state.conversations.find((c) => c.id === menu.id) ?? listed.find((c) => c.id === menu.id);
          if (!conversation) return null;
          return (
            <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
              <ConversationActionsMenu
                state={state}
                conversation={conversation}
                onClose={() => setMenu(null)}
                onRename={() => setRenamingID(menu.id)}
              />
            </ContextMenu>
          );
        })()
      ) : null}
    </section>
  );
}

function PinCell({
  state,
  conversation,
  renaming,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  renaming: boolean;
  onBeginRename: () => void;
  onRenameEnd: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  return (
    <div
      className={selected ? "pin-cell is-selected" : "pin-cell"}
      role="button"
      tabIndex={0}
      onClick={() => {
        if (!renaming) actions().selectConversation(conversation.id);
      }}
      onDoubleClick={() => onBeginRename()}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !renaming) actions().selectConversation(conversation.id);
      }}
    >
      <span className={conversation.unread ? "pin-dot" : "pin-dot is-off"} />
      <PinnedAvatarCluster people={pinPeopleFor(state, conversation)} diameter={56} />
      <span className="pin-title">
        {conversation.forkParentID ? <Icon name="fork" size={11} /> : null}
        {renaming ? (
          <RenameField conversation={conversation} displayTitle={title} onDone={onRenameEnd} />
        ) : (
          title
        )}
      </span>
      <ConversationLabelMarks labels={userLabelsOn(conversation, state.gmailLabels)} size={9} />
    </div>
  );
}

function ConversationRow({
  state,
  conversation,
  renaming,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  renaming: boolean;
  onBeginRename: () => void;
  onRenameEnd: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  const preview = snippet(state.messages[conversation.id] ?? []);
  const last = state.messages[conversation.id]?.at(-1);
  const outgoing = last ? last.from === state.account?.email : false;

  return (
    <div
      className={[
        "conv-row",
        selected ? "is-selected" : "",
        conversation.unread ? "is-unread" : "",
        conversation.mailbox === "spam" || conversation.mailbox === "archive" ? "has-restore" : "",
      ].join(" ")}
      role="button"
      tabIndex={0}
      onClick={() => {
        if (!renaming) actions().selectConversation(conversation.id);
      }}
      onDoubleClick={() => onBeginRename()}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !renaming) actions().selectConversation(conversation.id);
      }}
    >
      <div className="conv-top">
        {conversation.unread ? <span className="unread-dot" /> : <span className="unread-dot is-off" />}
        {conversation.forkParentID ? (
          <span className="conv-fork" title="Split from another thread">
            <Icon name="fork" size={12} />
          </span>
        ) : null}
        {renaming ? (
          <RenameField conversation={conversation} displayTitle={title} onDone={onRenameEnd} />
        ) : (
          <span className="conv-title">{title}</span>
        )}
        <ConversationLabelMarks labels={userLabelsOn(conversation, state.gmailLabels)} />
        <span className="conv-time">{relativeListTime(conversation.lastMessageAt)}</span>
        <span className="conv-dir" title={outgoing ? "You sent the last reply" : "Waiting for a response"}>
          {outgoing ? "↗" : "↙"}
        </span>
        <ListRestoreActions conversation={conversation} />
      </div>
      <div className="conv-snippet">{preview}</div>
    </div>
  );
}

function ListRestoreActions({ conversation }: { conversation: Conversation }) {
  const archiveHint = formatShortcutLabel(getBinding("archive"));
  if (conversation.mailbox === "spam") {
    return (
      <span className="conv-row-actions">
        <button
          className="ghost-chip conv-restore"
          type="button"
          title={archiveHint ? `Not Spam (${archiveHint})` : "Not Spam"}
          onClick={(e) => {
            e.stopPropagation();
            actions().setSpam(conversation.id, false);
          }}
        >
          Not Spam
        </button>
      </span>
    );
  }
  if (conversation.mailbox === "archive") {
    return (
      <span className="conv-row-actions">
        <button
          className="ghost-chip conv-restore"
          type="button"
          title={archiveHint ? `Unarchive (${archiveHint})` : "Unarchive"}
          onClick={(e) => {
            e.stopPropagation();
            actions().unarchive(conversation.id);
          }}
        >
          Unarchive
        </button>
      </span>
    );
  }
  return null;
}

function RenameField({
  conversation,
  displayTitle,
  onDone,
}: {
  conversation: Conversation;
  displayTitle: string;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(conversation.localTitle?.trim() || displayTitle);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    actions().renameConversation(conversation.id, draft);
    onDone();
  };
  return (
    <input
      ref={ref}
      className="name-rename conv-rename"
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") onDone();
      }}
    />
  );
}

function listTitle(state: AppState): string {
  const nav = state.nav;
  if (nav.kind === "unread") return "Unread";
  if (nav.kind === "waiting") return "Waiting";
  if (nav.kind === "tab") return nav.tab[0].toUpperCase() + nav.tab.slice(1);
  if (nav.kind === "label") {
    return state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "Label";
  }
  return nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1);
}

function pinPeopleFor(state: AppState, conversation: Conversation): Person[] {
  const self = new Set(
    [state.account?.email, state.google?.email]
      .filter((email): email is string => Boolean(email))
      .map((email) => email.toLowerCase()),
  );
  const others = conversation.participantEmails
    .filter((email) => !self.has(email.toLowerCase()))
    .map((email) => personForEmail(state.people, email))
    .filter((person): person is Person => Boolean(person));
  if (others.length > 0) return others;
  if (state.account) {
    return [
      personForEmail(state.people, state.account.email, accountPerson(state.account)) ??
        accountPerson(state.account),
    ];
  }
  return [];
}

function emptyCopy(state: AppState): string {
  if (state.dataMode === "real" && !state.google) {
    return "Connect Google in Settings → Accounts to see your mail.";
  }
  if (state.dataMode === "real" && state.syncLabel) return state.syncLabel;
  const nav = state.nav;
  if (nav.kind === "unread") return "Nothing unread.";
  if (nav.kind === "waiting") return "Nobody you’re waiting on.";
  if (nav.kind === "tab") return `Nothing in ${nav.tab}.`;
  if (nav.kind === "label") {
    const name = state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "that label";
    return `Nothing labeled ${name}.`;
  }
  return `Nothing in ${nav.mailbox}.`;
}
