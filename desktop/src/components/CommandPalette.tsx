import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RefreshCw, Settings } from "lucide-react";
import { getAppPrefs, setSidebarOpen, toggleConversationList, toggleInspector } from "../appPrefs";
import { conversationTitle, relativeListTime, snippet } from "../format";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding, type ShortcutId } from "../shortcuts";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { shortcutNavLabel, Z8L_BUCKETS, z8lBucketFor, z8lBucketLabel } from "../inboxSort";
import {
  actions,
  conversationWaitingStatus,
  FOLDERS,
  TABS,
  type AppState,
  type SettingsSection,
} from "../store";
import type { Conversation, InboxTab, Z8lBucket } from "../types";

type PaletteCommand = {
  id: string;
  title: string;
  subtitle: string;
  hint?: string;
  icon: ReactNode;
  pinned?: boolean;
  run: () => void;
};

type PaletteMail = {
  id: string;
  title: string;
  subtitle: string;
  conversation: Conversation;
};

type PaletteRow = { kind: "command"; item: PaletteCommand } | { kind: "mail"; item: PaletteMail };

const MAIL_LIMIT = 20;

const TAB_SHORTCUT: Record<InboxTab, ShortcutId> = {
  primary: "navPrimary",
  social: "navSocial",
  promotions: "navPromotions",
  updates: "navUpdates",
  forums: "navForums",
};

const Z8L_SHORTCUT: Record<Z8lBucket, ShortcutId> = {
  imbox: "navPrimary",
  feed: "navSocial",
  paperTrail: "navUpdates",
};

const FOLDER_SHORTCUT: Record<(typeof FOLDERS)[number]["id"], ShortcutId> = {
  drafts: "navDrafts",
  archive: "navArchive",
  spam: "navSpam",
  trash: "navTrash",
};

export function CommandPalette({ state, onClose }: { state: AppState; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => buildRows(state, query), [state, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActive(0);
  }, [query, rows.length]);

  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active, rows]);

  const run = (index: number) => {
    const row = rows[index];
    if (!row) return;
    onClose();
    if (row.kind === "command") row.item.run();
    else actions().openConversation(row.item.conversation.id);
  };

  return createPortal(
    <div className="command-palette-root" role="presentation">
      <button className="command-palette-backdrop" type="button" aria-label="Close command bar" onClick={onClose} />
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command bar"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => (rows.length === 0 ? 0 : (i + 1) % rows.length));
            return;
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (rows.length === 0 ? 0 : (i - 1 + rows.length) % rows.length));
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            run(active);
          }
        }}
      >
        <div className="command-palette-search">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search mail and commands"
            spellCheck={false}
            aria-label="Search mail and commands"
          />
        </div>
        <div className="command-palette-list" role="listbox">
          {rows.length === 0 ? (
            <div className="command-palette-empty">
              <span className="command-palette-empty-title">No matches</span>
              <span className="command-palette-empty-detail">
                {query.trim()
                  ? `Nothing for “${query.trim()}”. Try a name, subject, or command.`
                  : "No commands available right now."}
              </span>
            </div>
          ) : (
            rows.map((row, index) => {
              const selected = index === active;
              const prev = rows[index - 1];
              const section =
                row.kind === "command" && prev?.kind !== "command"
                  ? "Commands"
                  : row.kind === "mail" && prev?.kind !== "mail"
                    ? "Mail"
                    : null;
              return (
                <div key={row.kind === "command" ? row.item.id : row.item.id}>
                  {section ? <div className="command-palette-section">{section}</div> : null}
                  <button
                    ref={selected ? activeRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={selected ? "command-palette-row is-active" : "command-palette-row"}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => run(index)}
                  >
                    <span className="command-palette-icon">
                      {row.kind === "command" ? row.item.icon : <Icon name="primary" size={15} />}
                    </span>
                    <span className="command-palette-copy">
                      <strong>{row.item.title}</strong>
                      <em>{row.item.subtitle}</em>
                    </span>
                    {row.kind === "command" && row.item.hint ? (
                      <span className="command-palette-hint">{row.item.hint}</span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="command-palette-footer">
          {query.trim() ? null : <span>Type to search mail</span>}
          <span>↑↓ to move</span>
          <span>↵ to open</span>
          <span>esc to close</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function buildRows(state: AppState, rawQuery: string): PaletteRow[] {
  const query = rawQuery.trim();
  const commands = paletteCommands(state)
    .map((item) => ({
      item,
      score: Math.max(matchScore(item.title, query), matchScore(item.subtitle, query)),
    }))
    .filter((entry) => (query ? entry.score > 0 : entry.item.pinned))
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));

  const mail = query
    ? searchMail(state, query)
        .slice(0, MAIL_LIMIT)
        .map((item) => ({ kind: "mail" as const, item }))
    : [];

  return [...commands.map((entry) => ({ kind: "command" as const, item: entry.item })), ...mail];
}

function paletteCommands(state: AppState): PaletteCommand[] {
  const prefs = getAppPrefs();
  const hint = (id: ShortcutId) => formatShortcutLabel(getBinding(id));
  const settingsHint = hint("openSettings");
  const selected = state.conversations.find((c) => c.id === state.selectedID) ?? null;
  const selectedWaiting = selected ? conversationWaitingStatus(selected, state) : null;

  const settingsSections: { id: SettingsSection; title: string }[] = [
    { id: "general", title: "General" },
    { id: "accounts", title: "Accounts" },
    { id: "theme", title: "Appearance" },
    { id: "shortcuts", title: "Shortcuts" },
    { id: "labels", title: "Labels" },
    { id: "signature", title: "Signature" },
    { id: "slash", title: "Slash commands" },
    { id: "integrations", title: "Plugins" },
  ];

  return [
    {
      id: "compose",
      title: "New message",
      subtitle: "Start a new email",
      hint: hint("newMessage"),
      icon: <Icon name="compose" size={15} />,
      pinned: true,
      run: () => actions().beginCompose(),
    },
    {
      id: "nav-unread",
      title: "Unread",
      subtitle: "Show unread mail",
      hint: hint("navUnread"),
      icon: <Icon name="unread" size={15} />,
      pinned: true,
      run: () => actions().selectNav({ kind: "unread" }),
    },
    ...(prefs.waitingEnabled
      ? [
          {
            id: "nav-waiting",
            title: "Waiting",
            subtitle: "Threads waiting on a reply",
            hint: hint("navWaiting"),
            icon: <Icon name="sent" size={15} />,
            pinned: true,
            run: () => actions().selectNav({ kind: "waiting" }),
          },
        ]
      : []),
    ...(prefs.waitingEnabled && selectedWaiting
      ? [
          {
            id: "dismiss-waiting",
            title: waitingDismissLabel(selectedWaiting),
            subtitle:
              selectedWaiting === "dismissed"
                ? "Put this thread back in Waiting"
                : "Drop this thread from Waiting until you send again",
            hint: hint("dismissWaiting"),
            icon: <Icon name="noReply" size={15} />,
            pinned: true,
            run: () => {
              if (state.selectedID) actions().toggleWaitingDismiss(state.selectedID);
            },
          },
        ]
      : []),
    ...(prefs.inboxSortMode === "z8l"
      ? Z8L_BUCKETS.map((bucket) => ({
          id: `nav-z8l-${bucket.id}`,
          title: bucket.label,
          subtitle: bucket.detail,
          hint: hint(Z8L_SHORTCUT[bucket.id]),
          icon: <Icon name={bucket.id} size={15} />,
          pinned: bucket.id === "imbox",
          run: () => actions().selectNav({ kind: "z8l", bucket: bucket.id }),
        }))
      : TABS.map((tab) => ({
          id: `nav-tab-${tab.id}`,
          title: shortcutNavLabel(TAB_SHORTCUT[tab.id], "gmail") ?? tab.label,
          subtitle: `Go to ${tab.label}`,
          hint: hint(TAB_SHORTCUT[tab.id]),
          icon: <Icon name={tab.id} size={15} />,
          pinned: tab.id === "primary",
          run: () => actions().selectNav({ kind: "tab", tab: tab.id }),
        }))),
    ...(prefs.legacySentMailbox
      ? [
          {
            id: "nav-sent",
            title: "Sent",
            subtitle: "Go to Sent",
            hint: hint("goSent"),
            icon: <Icon name="sent" size={15} />,
            pinned: false,
            run: () => actions().selectNav({ kind: "mailbox", mailbox: "sent" }),
          },
        ]
      : []),
    ...FOLDERS.map((folder) => ({
      id: `nav-${folder.id}`,
      title: folder.label,
      subtitle: `Go to ${folder.label}`,
      hint: hint(FOLDER_SHORTCUT[folder.id]),
      icon: <Icon name={folder.id} size={15} />,
      pinned: folder.id === "archive" || folder.id === "spam",
      run: () => actions().selectNav({ kind: "mailbox", mailbox: folder.id }),
    })),
    {
      id: "nav-snoozed",
      title: "Snoozed",
      subtitle: "Threads coming back later",
      icon: <Icon name="snooze" size={15} />,
      pinned: false,
      run: () => actions().selectNav({ kind: "snoozed" }),
    },
    {
      id: "nav-scheduled",
      title: "Scheduled",
      subtitle: "Messages waiting to send",
      icon: <Icon name="schedule" size={15} />,
      pinned: false,
      run: () => actions().selectNav({ kind: "scheduled" }),
    },
    ...state.gmailLabels.map((label) => ({
      id: `label-${label.id}`,
      title: label.name,
      subtitle: "Go to label",
      icon: <Icon name="tag" size={15} />,
      pinned: false,
      run: () => actions().selectNav({ kind: "label", id: label.id }),
    })),
    {
      id: "settings",
      title: "Settings",
      subtitle: "Open settings",
      hint: settingsHint,
      icon: <Settings size={15} strokeWidth={1.75} />,
      pinned: true,
      run: () => actions().openSettings(),
    },
    ...settingsSections.map((section) => ({
      id: `settings-${section.id}`,
      title: section.title,
      subtitle: "Open settings",
      icon: <Settings size={15} strokeWidth={1.75} />,
      pinned: false,
      run: () => actions().openSettings(section.id),
    })),
    {
      id: "refresh",
      title: "Refresh",
      subtitle: "Resync this account",
      hint: hint("refresh"),
      icon: <RefreshCw size={15} strokeWidth={1.75} />,
      pinned: true,
      run: () => void actions().resync(),
    },
    {
      id: "toggle-inspector",
      title: prefs.inspectorOpen ? "Hide inspector" : "Show inspector",
      subtitle: "People and files for the open thread",
      hint: hint("toggleInspector"),
      icon: <Icon name="inspector" size={15} />,
      pinned: false,
      run: () => toggleInspector(),
    },
    {
      id: "toggle-list",
      title: prefs.conversationListOpen ? "Hide conversation list" : "Show conversation list",
      subtitle: "Toggle the thread list",
      hint: hint("toggleConversationList"),
      icon: <Icon name="unread" size={15} />,
      pinned: false,
      run: () => toggleConversationList(),
    },
    {
      id: "toggle-sidebar",
      title: prefs.sidebarOpen ? "Hide sidebar" : "Show sidebar",
      subtitle: "Toggle the mailbox sidebar",
      hint: hint("toggleSidebar"),
      icon: <Icon name="primary" size={15} />,
      pinned: false,
      run: () => setSidebarOpen(!prefs.sidebarOpen),
    },
  ];
}

function searchMail(state: AppState, query: string): PaletteMail[] {
  const self = new Set(state.account ? [state.account.email] : []);
  const mode = getAppPrefs().inboxSortMode;
  return state.conversations
    .map((conversation) => {
      const title = conversationTitle(conversation, state.people, self);
      const preview = snippet(state.messages[conversation.id] ?? []);
      const names = conversation.participantEmails
        .filter((email) => !self.has(email))
        .map((email) => state.people[email]?.name ?? email)
        .join(", ");
      const hay = `${title} ${preview} ${names} ${conversation.subject}`;
      return {
        score: matchScore(hay, query),
        item: {
          id: conversation.id,
          title,
          subtitle: [names || "Just you", mailboxLabel(conversation, state.messages, mode), relativeListTime(conversation.lastMessageAt)].join(
            " · ",
          ),
          conversation,
        } satisfies PaletteMail,
      };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        new Date(b.item.conversation.lastMessageAt).getTime() - new Date(a.item.conversation.lastMessageAt).getTime(),
    )
    .map((entry) => entry.item);
}

function mailboxLabel(conversation: Conversation, messages: AppState["messages"], mode: ReturnType<typeof getAppPrefs>["inboxSortMode"]): string {
  if (conversation.mailbox === "inbox") {
    if (mode === "z8l") return z8lBucketLabel(z8lBucketFor(conversation, messages[conversation.id] ?? []));
    const tab = conversation.inboxTab ?? "primary";
    return tab[0].toUpperCase() + tab.slice(1);
  }
  return conversation.mailbox[0].toUpperCase() + conversation.mailbox.slice(1);
}

function matchScore(haystack: string, query: string): number {
  const n = query.trim().toLowerCase();
  if (!n) return 1;
  const h = haystack.toLowerCase();
  if (h === n) return 6;
  if (h.startsWith(n)) return 5;
  if (h.includes(n)) return 4;
  const parts = n.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && parts.every((part) => h.includes(part))) return 3;
  return 0;
}
