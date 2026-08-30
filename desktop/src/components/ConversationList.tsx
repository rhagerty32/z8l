import { useEffect, useRef, useState } from "react";
import { conversationTitle, relativeListTime, snippet } from "../format";
import { Icon } from "../icons";
import { actions, listedConversations, type AppState } from "../store";
import type { Conversation } from "../types";

type Menu = { id: string; x: number; y: number };

export function ConversationList({ state }: { state: AppState }) {
  const listed = listedConversations(state);
  const pinned = listed.filter((c) => c.pinnedAt);
  const rest = listed.filter((c) => !c.pinnedAt);
  const title =
    state.nav.kind === "unread"
      ? "Unread"
      : state.nav.kind === "tab"
        ? state.nav.tab[0].toUpperCase() + state.nav.tab.slice(1)
        : state.nav.mailbox[0].toUpperCase() + state.nav.mailbox.slice(1);
  const [menu, setMenu] = useState<Menu | null>(null);

  return (
    <section className="list-pane">
      <header className="list-header">
        <div className="list-title">{title}</div>
        <button className="icon-btn" type="button" title="New message (⌘N)" onClick={() => actions().beginCompose()}>
          <Icon name="compose" />
        </button>
      </header>
      <label className="search">
        <Icon name="search" size={14} />
        <input
          value={state.search}
          onChange={(e) => actions().setSearch(e.target.value)}
          placeholder="Subject or sender"
          spellCheck={false}
        />
      </label>
      <div className="list-scroll">
        {listed.length === 0 ? (
          <div className="empty">
            <strong>{state.search ? "No matches" : "No conversations"}</strong>
            <span>{emptyCopy(state)}</span>
            {state.dataMode === "real" && !state.google && !state.search.trim() ? (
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
                onMenu={(x, y) => setMenu({ id: c.id, x, y })}
              />
            ))}
          </>
        )}
      </div>
      {menu ? <RowMenu menu={menu} conversation={state.conversations.find((c) => c.id === menu.id)} onClose={() => setMenu(null)} /> : null}
    </section>
  );
}

function PinCell({
  state,
  conversation,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  onMenu: (x: number, y: number) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  return (
    <button
      className={selected ? "pin-cell is-selected" : "pin-cell"}
      type="button"
      onClick={() => actions().selectConversation(conversation.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <span className={conversation.unread ? "pin-dot" : "pin-dot is-off"} />
      <span className="pin-title">{title}</span>
    </button>
  );
}

function ConversationRow({
  state,
  conversation,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  onMenu: (x: number, y: number) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  const preview = snippet(state.messages[conversation.id] ?? []);
  const last = state.messages[conversation.id]?.at(-1);
  const outgoing = last ? last.from === state.account?.email : false;

  return (
    <button
      className={["conv-row", selected ? "is-selected" : "", conversation.unread ? "is-unread" : ""].join(" ")}
      type="button"
      onClick={() => actions().selectConversation(conversation.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <div className="conv-top">
        {conversation.unread ? <span className="unread-dot" /> : <span className="unread-dot is-off" />}
        <span className="conv-title">{title}</span>
        <span className="conv-time">{relativeListTime(conversation.lastMessageAt)}</span>
        <span className="conv-dir" title={outgoing ? "You sent the last reply" : "Waiting for a response"}>
          {outgoing ? "↗" : "↙"}
        </span>
      </div>
      <div className="conv-snippet">{preview}</div>
    </button>
  );
}

function RowMenu({
  menu,
  conversation,
  onClose,
}: {
  menu: Menu;
  conversation: Conversation | undefined;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (!conversation) return null;
  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div ref={ref} className="menu" style={{ left: menu.x, top: menu.y }} role="menu">
      <button type="button" onClick={() => run(() => actions().togglePin(conversation.id))}>
        {conversation.pinnedAt ? "Unpin" : "Pin"}
      </button>
      <button type="button" onClick={() => run(() => actions().markUnread(conversation.id))} disabled={conversation.unread}>
        Mark as unread
      </button>
      <button type="button" onClick={() => run(() => actions().archive(conversation.id))}>
        Archive
      </button>
      <button className="danger" type="button" onClick={() => run(() => actions().trash(conversation.id))}>
        Delete
      </button>
    </div>
  );
}

function emptyCopy(state: AppState): string {
  if (state.search.trim()) return `Nothing matches “${state.search.trim()}”.`;
  if (state.dataMode === "real" && !state.google) {
    return "Connect Google in Settings → Accounts to see your mail.";
  }
  if (state.dataMode === "real" && state.syncLabel) return state.syncLabel;
  if (state.nav.kind === "unread") return "Nothing unread.";
  if (state.nav.kind === "tab") return `Nothing in ${state.nav.tab}.`;
  return `Nothing in ${state.nav.mailbox}.`;
}
