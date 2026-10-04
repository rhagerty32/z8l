import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Keyboard, RefreshCw, Settings } from "lucide-react";
import { getAppPrefs, toggleConversationList, toggleInspector, toggleSidebar } from "../appPrefs";
import { conversationTitle, relativeListTime, snippet } from "../format";
import { Icon } from "../icons";
import { requestOpenConversationActions } from "../conversationActions";
import { focusMessageByDelta, requestOpenMessageMenu } from "../messageFocus";
import {
  formatShortcutLabel,
  getBinding,
  type ShortcutBinding,
  type ShortcutId,
  useShortcutBindings,
} from "../shortcuts";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { ShortcutKeys } from "./ShortcutHint";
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

type PaletteGroup = "suggested" | "navigate" | "mailbox" | "labels" | "view" | "settings" | "mail";

type PaletteCommand = {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: ShortcutId;
  icon: ReactNode;
  pinned?: boolean;
  group: Exclude<PaletteGroup, "mail">;
  run: () => void;
};

type PaletteMail = {
  id: string;
  title: string;
  subtitle: string;
  when: string;
  conversation: Conversation;
};

type PaletteRow = { kind: "command"; item: PaletteCommand } | { kind: "mail"; item: PaletteMail };

const MAIL_LIMIT = 20;

const GROUP_ORDER: PaletteGroup[] = ["suggested", "navigate", "mailbox", "labels", "view", "settings", "mail"];

const GROUP_LABEL: Record<PaletteGroup, string> = {
  suggested: "Suggested",
  navigate: "Go to",
  mailbox: "Mailboxes",
  labels: "Labels",
  view: "View",
  settings: "Preferences",
  mail: "Mail",
};

const PIN_RANK: Record<string, number> = {
  compose: 0,
  "nav-unread": 1,
  "nav-waiting": 2,
  "dismiss-waiting": 3,
  refresh: 4,
  "conversation-actions": 5,
  "nav-z8l-imbox": 0,
  "nav-tab-primary": 0,
  "nav-z8l-feed": 1,
  "nav-tab-social": 1,
  "nav-z8l-paperTrail": 2,
  settings: 0,
  "nav-archive": 0,
  "nav-spam": 1,
  "nav-drafts": 2,
  "nav-trash": 3,
  "nav-snoozed": 4,
  "nav-scheduled": 5,
  "toggle-inspector": 0,
  "toggle-list": 1,
  "toggle-sidebar": 2,
  "keyboard-help": 3,
};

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

const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const RETURN_CLASS = "command-palette-return";

function isReturnable(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el === document.body || el === document.documentElement) return false;
  if (el.closest(".command-palette, .command-palette-root")) return false;
  if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
  const tag = el.tagName;
  if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return el.tabIndex >= 0;
}

export function rememberCommandPaletteOpener(active: Element | null = document.activeElement): HTMLElement | null {
  document.querySelectorAll(`.${RETURN_CLASS}`).forEach((node) => node.classList.remove(RETURN_CLASS));
  if (active instanceof HTMLElement && isReturnable(active)) return active;
  return document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
}

export function restoreCommandPaletteFocus(target: HTMLElement | null) {
  const el =
    target && target.isConnected
      ? target
      : document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
  if (!el) return;
  const paint = () => {
    if (!el.isConnected) return;
    el.classList.add(RETURN_CLASS);
    if (document.activeElement !== el) el.focus({ preventScroll: true });
  };
  paint();
  const frame = window.requestAnimationFrame(() => {
    const current = document.activeElement;
    const lost =
      !(current instanceof HTMLElement) ||
      current === document.body ||
      current === document.documentElement ||
      !current.isConnected;
    if (lost) paint();
  });
  const clear = () => {
    window.cancelAnimationFrame(frame);
    el.classList.remove(RETURN_CLASS);
    el.removeEventListener("blur", clear);
  };
  el.addEventListener("blur", clear);
}

export function CommandPalette({
  state,
  onClose,
  onShowKeyboardHelp,
  initialQuery = "",
  initialActive = 0,
}: {
  state: AppState;
  onClose: () => void;
  onShowKeyboardHelp: () => void;
  initialQuery?: string;
  initialActive?: number;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(initialActive);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const seededQuery = useRef<string | null>(initialQuery);
  useShortcutBindings();
  const rows = useMemo(
    () => buildRows(state, query, onShowKeyboardHelp),
    [state, query, onShowKeyboardHelp],
  );
  const searching = Boolean(query.trim());
  const activeIndex = rows.length === 0 ? 0 : Math.min(active, rows.length - 1);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const palette = document.querySelector(".command-palette");
      const target = event.target;
      if (target instanceof Node && palette?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (seededQuery.current !== null && query === seededQuery.current) return;
    seededQuery.current = null;
    setActive(0);
  }, [query]);

  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, rows]);

  const run = (index: number) => {
    const row = rows[index];
    if (!row) return;
    onClose();
    if (row.kind === "command") row.item.run();
    else actions().openConversation(row.item.conversation.id);
  };

  const activeRow = rows[activeIndex];
  const activeId = activeRow ? rowDomId(activeRow) : undefined;
  const footerLabel = `${formatShortcutLabel(UP_BINDING)} ${formatShortcutLabel(DOWN_BINDING)} move, ${formatShortcutLabel(ENTER_BINDING)} run, ${formatShortcutLabel(ESCAPE_BINDING)} close`;

  return createPortal(
    <div className="command-palette-root" role="presentation">
      <button
        className="command-palette-backdrop"
        type="button"
        tabIndex={-1}
        aria-label="Close command bar"
        onClick={onClose}
      />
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
          if (e.key === "Tab") {
            e.preventDefault();
            inputRef.current?.focus();
            return;
          }
          if (e.key === "Home") {
            e.preventDefault();
            setActive(0);
            return;
          }
          if (e.key === "End") {
            e.preventDefault();
            setActive(rows.length === 0 ? 0 : rows.length - 1);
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
            run(activeIndex);
          }
        }}
      >
        <div className="command-palette-body">
          <div className="command-palette-well">
            <label className="command-palette-search">
              <Icon name="search" size={15} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search mail and commands"
                spellCheck={false}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded
                aria-controls="command-palette-list"
                aria-activedescendant={activeId}
                aria-label="Search mail and commands"
              />
            </label>
            {rows.length === 0 ? (
              <div className="command-palette-empty" id="command-palette-list" role="status">
                <strong className="command-palette-empty-title">No matches</strong>
                <span className="command-palette-empty-detail">
                  {searching
                    ? `Nothing for “${query.trim()}”. Try a name, subject, or command.`
                    : "No commands available right now."}
                </span>
              </div>
            ) : (
              <div className="command-palette-list" id="command-palette-list" role="listbox" aria-label="Commands and mail">
                {rows.map((row, index) => {
                  const selected = index === activeIndex;
                  const group = groupOf(row);
                  const prev = index > 0 ? groupOf(rows[index - 1]) : null;
                  const section = group !== prev ? GROUP_LABEL[group] : null;
                  const id = rowDomId(row);
                  return (
                    <div key={id} className="command-palette-item">
                      {section ? <div className="command-palette-section">{section}</div> : null}
                      <button
                        id={id}
                        ref={selected ? activeRef : undefined}
                        type="button"
                        tabIndex={-1}
                        role="option"
                        aria-selected={selected}
                        className={selected ? "command-palette-row is-active" : "command-palette-row"}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => run(index)}
                      >
                        <span className="command-palette-icon">
                          {row.kind === "command" ? row.item.icon : <Icon name="mailOpen" size={14} />}
                        </span>
                        <span className="command-palette-copy">
                          <strong>{row.item.title}</strong>
                          <em>{row.item.subtitle}</em>
                        </span>
                        {row.kind === "command" && row.item.shortcut ? (
                          <span className="command-palette-keys">
                            <ShortcutKeys binding={getBinding(row.item.shortcut)} />
                          </span>
                        ) : null}
                        {row.kind === "mail" ? <span className="command-palette-when">{row.item.when}</span> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <footer className="command-palette-footer">
          <p className="command-palette-footer-hints" aria-label={footerLabel}>
            <span>
              <ShortcutKeys binding={UP_BINDING} />
              <ShortcutKeys binding={DOWN_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              run
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              close
            </span>
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function rowDomId(row: PaletteRow): string {
  return row.kind === "command" ? `command-palette-cmd-${row.item.id}` : `command-palette-mail-${row.item.id}`;
}

function groupOf(row: PaletteRow): PaletteGroup {
  return row.kind === "mail" ? "mail" : row.item.group;
}

function groupRank(group: PaletteGroup): number {
  const index = GROUP_ORDER.indexOf(group);
  return index < 0 ? GROUP_ORDER.length : index;
}

function pinRank(id: string): number {
  return PIN_RANK[id] ?? 40;
}

function buildRows(state: AppState, rawQuery: string, showKeyboardHelp: () => void): PaletteRow[] {
  const query = rawQuery.trim();
  const commands = paletteCommands(state, showKeyboardHelp)
    .map((item) => ({
      kind: "command" as const,
      item,
      score: Math.max(matchScore(item.title, query), matchScore(item.subtitle, query)),
    }))
    .filter((entry) => (query ? entry.score > 0 : entry.item.pinned));

  const mail = query
    ? searchMail(state, query)
        .slice(0, MAIL_LIMIT)
        .map((entry) => ({ kind: "mail" as const, item: entry.item, score: entry.score }))
    : [];

  return [...commands, ...mail].sort((a, b) => {
    const groupA = groupOf(a);
    const groupB = groupOf(b);
    const byGroup = groupRank(groupA) - groupRank(groupB);
    if (byGroup) return byGroup;
    if (b.score !== a.score) return b.score - a.score;
    if (a.kind === "command" && b.kind === "command") {
      const byPin = pinRank(a.item.id) - pinRank(b.item.id);
      if (byPin) return byPin;
    }
    if (a.kind === "mail" && b.kind === "mail") {
      return (
        new Date(b.item.conversation.lastMessageAt).getTime() - new Date(a.item.conversation.lastMessageAt).getTime()
      );
    }
    return a.item.title.localeCompare(b.item.title);
  });
}

function paletteCommands(state: AppState, showKeyboardHelp: () => void): PaletteCommand[] {
  const prefs = getAppPrefs();
  const selected = state.conversations.find((c) => c.id === state.selectedID) ?? null;
  const selectedWaiting = selected ? conversationWaitingStatus(selected, state) : null;

  const settingsSections: { id: SettingsSection; title: string }[] = [
    { id: "accounts", title: "Accounts" },
    { id: "general", title: "General" },
    { id: "theme", title: "Appearance" },
    { id: "shortcuts", title: "Keyboard shortcuts" },
    { id: "labels", title: "Labels" },
    { id: "slash", title: "Slash commands" },
    { id: "signature", title: "Signature" },
    { id: "integrations", title: "Plugins" },
    { id: "review", title: "Review Window" },
  ];

  return [
    {
      id: "compose",
      title: "New message",
      subtitle: "Start a new email",
      shortcut: "newMessage",
      icon: <Icon name="compose" size={14} />,
      pinned: true,
      group: "suggested",
      run: () => actions().beginCompose(),
    },
    {
      id: "nav-unread",
      title: "Unread",
      subtitle: "Show unread mail",
      shortcut: "navUnread",
      icon: <Icon name="unread" size={14} />,
      pinned: true,
      group: "suggested",
      run: () => actions().selectNav({ kind: "unread" }),
    },
    ...(prefs.waitingEnabled
      ? [
          {
            id: "nav-waiting",
            title: "Waiting",
            subtitle: "Threads waiting on a reply",
            shortcut: "navWaiting" as const,
            icon: <Icon name="sent" size={14} />,
            pinned: true,
            group: "suggested" as const,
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
            shortcut: "dismissWaiting" as const,
            icon: <Icon name="noReply" size={14} />,
            pinned: true,
            group: "suggested" as const,
            run: () => {
              if (state.selectedID) actions().toggleWaitingDismiss(state.selectedID);
            },
          },
        ]
      : []),
    ...(selected
      ? [
          {
            id: "conversation-actions",
            title: "Conversation actions",
            subtitle: "Pin, mute, label, remind, archive, and more",
            shortcut: "openConversationMenu" as const,
            icon: <Icon name="more" size={14} />,
            pinned: true,
            group: "suggested" as const,
            run: () => {
              const id = state.selectedID;
              window.setTimeout(() => requestOpenConversationActions(id), 0);
            },
          },
          {
            id: "next-message",
            title: "Next message",
            subtitle: "Focus the next message in this thread",
            shortcut: "nextMessage" as const,
            icon: <Icon name="chevronDown" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => focusMessageByDelta(1), 0);
            },
          },
          {
            id: "previous-message",
            title: "Previous message",
            subtitle: "Focus the previous message in this thread",
            shortcut: "previousMessage" as const,
            icon: <Icon name="chevronUp" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => focusMessageByDelta(-1), 0);
            },
          },
          {
            id: "message-actions",
            title: "Message actions",
            subtitle: "Reply, forward, copy, or view raw for this message",
            icon: <Icon name="more" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => requestOpenMessageMenu(), 0);
            },
          },
        ]
      : []),
    {
      id: "refresh",
      title: "Refresh",
      subtitle: "Resync this account",
      shortcut: "refresh",
      icon: <RefreshCw size={14} strokeWidth={1.75} />,
      pinned: true,
      group: "suggested",
      run: () => void actions().resync(),
    },
    ...(prefs.inboxSortMode === "z8l"
      ? Z8L_BUCKETS.map((bucket) => ({
          id: `nav-z8l-${bucket.id}`,
          title: bucket.label,
          subtitle: bucket.detail,
          shortcut: Z8L_SHORTCUT[bucket.id],
          icon: <Icon name={bucket.id} size={14} />,
          pinned: bucket.id === "imbox",
          group: "navigate" as const,
          run: () => actions().selectNav({ kind: "z8l", bucket: bucket.id }),
        }))
      : TABS.map((tab) => ({
          id: `nav-tab-${tab.id}`,
          title: shortcutNavLabel(TAB_SHORTCUT[tab.id], "gmail") ?? tab.label,
          subtitle: `Go to ${tab.label}`,
          shortcut: TAB_SHORTCUT[tab.id],
          icon: <Icon name={tab.id} size={14} />,
          pinned: tab.id === "primary",
          group: "navigate" as const,
          run: () => actions().selectNav({ kind: "tab", tab: tab.id }),
        }))),
    ...(prefs.legacySentMailbox
      ? [
          {
            id: "nav-sent",
            title: "Sent",
            subtitle: "Go to Sent",
            shortcut: "goSent" as const,
            icon: <Icon name="sent" size={14} />,
            pinned: false,
            group: "mailbox" as const,
            run: () => actions().selectNav({ kind: "mailbox", mailbox: "sent" }),
          },
        ]
      : []),
    ...FOLDERS.map((folder) => ({
      id: `nav-${folder.id}`,
      title: folder.label,
      subtitle: `Go to ${folder.label}`,
      shortcut: FOLDER_SHORTCUT[folder.id],
      icon: <Icon name={folder.id} size={14} />,
      pinned: folder.id === "archive" || folder.id === "spam",
      group: "mailbox" as const,
      run: () => actions().selectNav({ kind: "mailbox", mailbox: folder.id }),
    })),
    {
      id: "nav-snoozed",
      title: "Snoozed",
      subtitle: "Threads coming back later",
      icon: <Icon name="snooze" size={14} />,
      pinned: false,
      group: "mailbox",
      run: () => actions().selectNav({ kind: "snoozed" }),
    },
    {
      id: "nav-scheduled",
      title: "Scheduled",
      subtitle: "Messages waiting to send",
      icon: <Icon name="schedule" size={14} />,
      pinned: false,
      group: "mailbox",
      run: () => actions().selectNav({ kind: "scheduled" }),
    },
    ...state.gmailLabels.map((label) => ({
      id: `label-${label.id}`,
      title: label.name,
      subtitle: "Go to label",
      icon: <Icon name="tag" size={14} />,
      pinned: false,
      group: "labels" as const,
      run: () => actions().selectNav({ kind: "label", id: label.id }),
    })),
    {
      id: "settings",
      title: "Preferences",
      subtitle: "Open preferences",
      shortcut: "openSettings",
      icon: <Settings size={14} strokeWidth={1.75} />,
      pinned: true,
      group: "settings",
      run: () => actions().openSettings(),
    },
    ...settingsSections.map((section) => ({
      id: `settings-${section.id}`,
      title: section.title,
      subtitle: "Preferences",
      icon: <Settings size={14} strokeWidth={1.75} />,
      pinned: false,
      group: "settings" as const,
      run: () => actions().openSettings(section.id),
    })),
    {
      id: "toggle-inspector",
      title: prefs.inspectorOpen ? "Hide inspector" : "Show inspector",
      subtitle: "People and files for the open thread",
      shortcut: "toggleInspector",
      icon: <Icon name="inspector" size={14} />,
      pinned: false,
      group: "view",
      run: () => toggleInspector(),
    },
    {
      id: "toggle-list",
      title: prefs.conversationListOpen ? "Hide conversation list" : "Show conversation list",
      subtitle: "Toggle the thread list",
      shortcut: "toggleConversationList",
      icon: <Icon name="unread" size={14} />,
      pinned: false,
      group: "view",
      run: () => toggleConversationList(),
    },
    {
      id: "toggle-sidebar",
      title: prefs.sidebarOpen ? "Hide sidebar" : "Show sidebar",
      subtitle: "Toggle the mailbox sidebar",
      shortcut: "toggleSidebar",
      icon: <Icon name="sidebar" size={14} />,
      pinned: false,
      group: "view",
      run: () => toggleSidebar(),
    },
    {
      id: "keyboard-help",
      title: "Keyboard shortcuts",
      subtitle: "Cheat sheet",
      shortcut: "keyboardHelp",
      icon: <Keyboard size={14} strokeWidth={1.75} />,
      pinned: true,
      group: "view",
      run: () => showKeyboardHelp(),
    },
  ];
}

function searchMail(
  state: AppState,
  query: string,
): { score: number; item: PaletteMail }[] {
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
          subtitle: [names || "Just you", mailboxLabel(conversation, state.messages, mode)].join(" · "),
          when: relativeListTime(conversation.lastMessageAt),
          conversation,
        } satisfies PaletteMail,
      };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        new Date(b.item.conversation.lastMessageAt).getTime() - new Date(a.item.conversation.lastMessageAt).getTime(),
    );
}

function mailboxLabel(
  conversation: Conversation,
  messages: AppState["messages"],
  mode: ReturnType<typeof getAppPrefs>["inboxSortMode"],
): string {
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
