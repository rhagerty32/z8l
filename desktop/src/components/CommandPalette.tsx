import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bell, BellOff, Check, Forward, Keyboard, Paperclip, Redo2, RefreshCw, Reply, ReplyAll, Settings, Undo2 } from "lucide-react";
import { getAppPrefs, isThreadMuted, toggleConversationList, toggleInspector, toggleSidebar } from "../appPrefs";
import { conversationTitle, relativeListTime, snippet } from "../format";
import { Icon } from "../icons";
import { requestOpenConversationActions, requestOpenLabel, requestOpenRemind } from "../conversationActions";
import {
  alignLabel,
  alignMute,
  alignPin,
  bulkArchive,
  bulkMarkRead,
  bulkMarkUnread,
  bulkSnooze,
  bulkSpam,
  bulkTrash,
  bulkUnsnooze,
  bulkWaiting,
  clearRowSelection,
  currentActionIds,
  extendFocusedSelection,
  selectAllVisibleRows,
  toggleFocusedRow,
} from "../threadBulk";
import { getThreadMultiSelect } from "../threadMultiSelect";
import {
  focusLatestMessage,
  focusMessageByDelta,
  forwardFocusedMessage,
  openFocusedAttachment,
  replyToFocusedMessage,
  requestOpenMessageMenu,
  toggleAllMessages,
  toggleFocusedMessage,
} from "../messageFocus";
import { focusAdjacentSurface } from "../surfaceFocus";
import { listSchedulePresets, resolveSchedulePreset } from "../schedulePresets";
import { formatSnoozeWhen, isSnoozed } from "../snooze";
import { selectNodeContents } from "../threadCopy";
import { findHitsInThreads } from "../threadFind";
import { getWorkspaceFind, openWorkspaceFind, stepWorkspaceFind, visibleThreadIDs } from "../workspaceFind";
import { rememberFindOpener } from "./ThreadFindBar";
import {
  formatShortcutLabel,
  getBinding,
  type ShortcutBinding,
  type ShortcutId,
  useShortcutBindings,
} from "../shortcuts";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { ShortcutAlternates, ShortcutKeys } from "./ShortcutHint";
import { goSequenceParts, goTargetForShortcut, type GoContext } from "../goTo";
import { arriveAtNav } from "../mailboxLanding";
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

type PaletteGroup = "suggested" | "thread" | "navigate" | "mailbox" | "labels" | "view" | "settings" | "mail";

type PaletteCommand = {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: ShortcutId;
  /** Second key of a G then key jump, when this command has no shortcut id. */
  sequenceKey?: string;
  keys?: ShortcutBinding;
  icon: ReactNode;
  pinned?: boolean;
  /** Leave focus where the command puts it, instead of returning to the opener. */
  keepFocus?: boolean;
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

const GROUP_ORDER: PaletteGroup[] = ["suggested", "thread", "navigate", "mailbox", "labels", "view", "settings", "mail"];

const GROUP_LABEL: Record<PaletteGroup, string> = {
  suggested: "Suggested",
  thread: "Thread",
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
  reply: 2,
  "archive-thread": 3,
  "mark-thread": 4,
  remind: 5,
  "open-label": 6,
  "nav-waiting": 6,
  "dismiss-waiting": 7,
  refresh: 8,
  "conversation-actions": 9,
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
  "focus-previous-surface": 3,
  "focus-next-surface": 4,
  "keyboard-help": 5,
  "go-menu": 0,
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
  onOpenGo,
  initialQuery = "",
  initialActive = 0,
}: {
  state: AppState;
  onClose: (options?: { restore?: boolean }) => void;
  onShowKeyboardHelp: () => void;
  onOpenGo: () => void;
  initialQuery?: string;
  initialActive?: number;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(initialActive);
  const inputRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const seededQuery = useRef<string | null>(initialQuery);
  useShortcutBindings();
  const rows = useMemo(
    () => buildRows(state, query, onShowKeyboardHelp, onOpenGo),
    [state, query, onShowKeyboardHelp, onOpenGo],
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
    onClose(row.kind === "command" && row.item.keepFocus ? { restore: false } : undefined);
    if (row.kind === "command") row.item.run();
    else actions().openConversation(row.item.conversation.id);
  };

  const activeRow = rows[activeIndex];
  const activeId = activeRow ? rowDomId(activeRow) : undefined;
  const canClear = searching && rows.length === 0;
  const enterLabel = canClear ? "clear" : "run";
  const footerLabel = `${formatShortcutLabel(UP_BINDING)} ${formatShortcutLabel(DOWN_BINDING)} move, ${formatShortcutLabel(ENTER_BINDING)} ${enterLabel}, ${formatShortcutLabel(ESCAPE_BINDING)} close`;

  const clearSearch = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  const focusClear = () => {
    clearRef.current?.focus();
  };

  return createPortal(
    <div className="command-palette-root" role="presentation">
      <button
        className="command-palette-backdrop"
        type="button"
        tabIndex={-1}
        aria-label="Close command bar"
        onClick={() => onClose()}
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
            if (!canClear) {
              inputRef.current?.focus();
              return;
            }
            const onClear = document.activeElement === clearRef.current;
            if (onClear) inputRef.current?.focus();
            else focusClear();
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
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (canClear) {
              e.preventDefault();
              if (document.activeElement === clearRef.current) inputRef.current?.focus();
              else focusClear();
              return;
            }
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
            if (canClear) {
              clearSearch();
              return;
            }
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
                  {searching ? `Nothing for “${query.trim()}”.` : "Nothing to run right now."}
                </span>
                {canClear ? (
                  <button
                    ref={clearRef}
                    className="command-palette-clear"
                    type="button"
                    onClick={clearSearch}
                  >
                    Clear search
                    <ShortcutKeys binding={ENTER_BINDING} />
                  </button>
                ) : null}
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
                        {row.kind === "command" && commandHasKeys(row.item) ? (
                          <span className="command-palette-keys">
                            <ShortcutAlternates
                              binding={commandKeys(row.item)}
                              sequence={commandSequence(row.item)}
                            />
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
              {enterLabel}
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

function commandKeys(item: PaletteCommand): ShortcutBinding | null {
  const binding = item.keys ?? (item.shortcut ? getBinding(item.shortcut) : null);
  if (!binding?.key) return null;
  return binding;
}

function paletteGoContext(): GoContext {
  const prefs = getAppPrefs();
  return {
    inboxSortMode: prefs.inboxSortMode,
    waitingEnabled: prefs.waitingEnabled,
    legacySentMailbox: prefs.legacySentMailbox,
  };
}

function commandSequence(item: PaletteCommand): string[] {
  if (item.shortcut === "openGo") return [];
  const second =
    item.sequenceKey ?? (item.shortcut ? goTargetForShortcut(item.shortcut, paletteGoContext())?.key : undefined);
  if (!second) return [];
  return goSequenceParts(getBinding("openGo"), second);
}

function commandHasKeys(item: PaletteCommand): boolean {
  return Boolean(commandKeys(item) || commandSequence(item).length);
}

function commandSearchText(item: PaletteCommand): string {
  return commandSequence(item).join(" ");
}

function focusReply(id: string, mode: "reply" | "replyAll") {
  window.setTimeout(() => {
    if (replyToFocusedMessage(mode)) return;
    actions().applyReplyMode(id, mode);
    document.querySelector<HTMLElement>(".composer-editor")?.focus();
  }, 0);
}

function stepFind(state: AppState, delta: number) {
  const find = getWorkspaceFind();
  if (!find.open) {
    rememberFindOpener();
    openWorkspaceFind();
    return;
  }
  const hits = findHitsInThreads(
    visibleThreadIDs(state).map((conversationID) => ({
      conversationID,
      messages: state.messages[conversationID] ?? [],
    })),
    find.query,
  );
  stepWorkspaceFind(delta, hits.length);
}

function threadPaletteCommands(state: AppState, selected: Conversation | null): PaletteCommand[] {
  const id = selected?.id ?? null;
  const commands: PaletteCommand[] = [
    {
      id: "undo",
      title: "Undo",
      subtitle: "Undo the last mailbox action",
      shortcut: "undo",
      icon: <Undo2 size={14} strokeWidth={1.75} />,
      group: "thread",
      run: () => actions().undoMailbox(),
    },
    {
      id: "redo",
      title: "Redo",
      subtitle: "Redo the last undone mailbox action",
      shortcut: "redo",
      icon: <Redo2 size={14} strokeWidth={1.75} />,
      group: "thread",
      run: () => actions().redoMailbox(),
    },
    {
      id: "find-in-thread",
      title: "Find in threads",
      subtitle: "Search the open reading pane",
      shortcut: "findInThread",
      icon: <Icon name="search" size={14} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => {
          rememberFindOpener();
          openWorkspaceFind();
        }, 0);
      },
    },
    {
      id: "find-next",
      title: "Find next",
      subtitle: "Jump to the next match",
      shortcut: "findNext",
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => stepFind(state, 1), 0);
      },
    },
    {
      id: "find-previous",
      title: "Find previous",
      subtitle: "Jump to the previous match",
      shortcut: "findPrevious",
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => stepFind(state, -1), 0);
      },
    },
    {
      id: "select-thread",
      title: "Select thread",
      subtitle: "Select the text in the open reading pane",
      shortcut: "selectThread",
      icon: <Icon name="mailOpen" size={14} />,
      group: "thread",
      run: () => {
        const scroller = document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive) .thread-scroll");
        if (scroller) selectNodeContents(scroller);
      },
    },
    {
      id: "toggle-row-select",
      title: "Select row",
      subtitle: "Toggle the focused list row. Actions apply to every selected row.",
      shortcut: "toggleRowSelect",
      icon: <Check size={14} strokeWidth={1.75} />,
      keepFocus: true,
      pinned: getThreadMultiSelect().ids.length > 0,
      group: "thread",
      run: () => toggleFocusedRow(id),
    },
    {
      id: "extend-selection-down",
      title: "Extend selection down",
      subtitle: "Add the next visible row and move there",
      shortcut: "extendSelectionDown",
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      pinned: getThreadMultiSelect().ids.length > 0,
      group: "thread",
      run: () => extendFocusedSelection(1, id),
    },
    {
      id: "extend-selection-up",
      title: "Extend selection up",
      subtitle: "Add the previous visible row and move there",
      shortcut: "extendSelectionUp",
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      pinned: getThreadMultiSelect().ids.length > 0,
      group: "thread",
      run: () => extendFocusedSelection(-1, id),
    },
    {
      id: "select-all-visible",
      title: "Select all visible",
      subtitle: "Select every row in the list",
      shortcut: "selectAllVisible",
      icon: <Check size={14} strokeWidth={1.75} />,
      keepFocus: true,
      pinned: getThreadMultiSelect().ids.length > 0,
      group: "thread",
      run: () => selectAllVisibleRows(id),
    },
    {
      id: "clear-row-selection",
      title: "Clear selection",
      subtitle: "Drop the checked rows. The open thread stays put.",
      shortcut: "clearRowSelection",
      icon: <Icon name="close" size={14} />,
      keepFocus: true,
      pinned: getThreadMultiSelect().ids.length > 0,
      group: "thread",
      run: () => clearRowSelection(id),
    },
  ];

  if (!selected || !id) return commands;

  const mailbox = selected.mailbox;
  const canRemind = mailbox !== "trash" && mailbox !== "spam";
  const muted = isThreadMuted(id);
  const applied = new Set(selected.userLabelIDs ?? []);

  commands.push(
    {
      id: "reply",
      title: "Reply",
      subtitle: "Reply to the focused message",
      shortcut: "focusReply",
      icon: <Reply size={14} strokeWidth={1.75} />,
      pinned: true,
      keepFocus: true,
      group: "suggested",
      run: () => focusReply(id, "reply"),
    },
    {
      id: "reply-all",
      title: "Reply all",
      subtitle: "Reply all on the focused message",
      shortcut: "replyAll",
      icon: <ReplyAll size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "thread",
      run: () => focusReply(id, "replyAll"),
    },
    {
      id: "forward",
      title: "Forward",
      subtitle: "Forward the focused message",
      shortcut: "forwardMessage",
      icon: <Forward size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => forwardFocusedMessage(), 0);
      },
    },
    {
      id: "next-conversation",
      title: "Next conversation",
      subtitle: "Open the next thread in the list",
      shortcut: "nextConversation",
      icon: <Icon name="chevronDown" size={14} />,
      group: "thread",
      run: () => actions().selectRelative(1),
    },
    {
      id: "previous-conversation",
      title: "Previous conversation",
      subtitle: "Open the previous thread in the list",
      shortcut: "previousConversation",
      icon: <Icon name="chevronUp" size={14} />,
      group: "thread",
      run: () => actions().selectRelative(-1),
    },
  );

  if (mailbox === "spam") {
    commands.push({
      id: "archive-thread",
      title: "Not spam",
      subtitle: "Mark the focused row, or this thread, as not spam",
      shortcut: "spam",
      icon: <Icon name="spam" size={14} />,
      pinned: true,
      group: "suggested",
      run: () => bulkSpam(currentActionIds(id)),
    });
  } else if (mailbox === "archive") {
    commands.push({
      id: "archive-thread",
      title: "Unarchive",
      subtitle: "Restore the focused row, or this thread, to the inbox",
      shortcut: "archive",
      icon: <Icon name="archive" size={14} />,
      pinned: true,
      group: "suggested",
      run: () => bulkArchive(currentActionIds(id)),
    });
  } else if (mailbox !== "trash") {
    commands.push({
      id: "archive-thread",
      title: "Archive",
      subtitle: "Archive the focused row, or this thread",
      shortcut: "archive",
      icon: <Icon name="archive" size={14} />,
      pinned: true,
      group: "suggested",
      run: () => bulkArchive(currentActionIds(id)),
    });
  }

  commands.push(
    selected.unread
      ? {
          id: "mark-thread",
          title: "Mark as read",
          subtitle: "Clear the unread mark",
          shortcut: "markRead",
          icon: <Icon name="mailOpen" size={14} />,
          pinned: true,
          group: "suggested",
          run: () => bulkMarkRead(currentActionIds(id)),
        }
      : {
          id: "mark-thread",
          title: "Mark as unread",
          subtitle: "Keep this thread unread",
          shortcut: "markUnread",
          icon: <Icon name="unread" size={14} />,
          pinned: true,
          group: "suggested",
          run: () => bulkMarkUnread(currentActionIds(id)),
        },
  );

  if (mailbox !== "trash" && mailbox !== "spam") {
    commands.push({
      id: "spam-thread",
      title: "Move to spam",
      subtitle: "Send this thread to Spam",
      shortcut: "spam",
      icon: <Icon name="spam" size={14} />,
      group: "thread",
      run: () => bulkSpam(currentActionIds(id)),
    });
  }

  commands.push(
    {
      id: "pin-thread",
      title: selected.pinnedAt ? "Unpin" : "Pin",
      subtitle: selected.pinnedAt ? "Remove this thread from the top" : "Keep this thread at the top",
      shortcut: "togglePin",
      icon: <Icon name="pin" size={14} />,
      group: "thread",
      run: () => alignPin(currentActionIds(id), id),
    },
    {
      id: "mute-thread",
      title: muted ? "Unmute notifications" : "Mute notifications",
      subtitle: muted ? "Allow banners for this thread again" : "Silence banners for this thread",
      shortcut: "toggleMute",
      icon: muted ? <Bell size={14} strokeWidth={1.75} /> : <BellOff size={14} strokeWidth={1.75} />,
      group: "thread",
      run: () => alignMute(currentActionIds(id), id),
    },
    {
      id: "delete-thread",
      title: mailbox === "trash" ? "Delete forever" : "Delete",
      subtitle: mailbox === "trash" ? "Remove this thread permanently" : "Move this thread to Trash",
      shortcut: "trash",
      icon: <Icon name="trash" size={14} />,
      group: "thread",
      run: () => bulkTrash(currentActionIds(id)),
    },
  );

  if (canRemind) {
    commands.push({
      id: "remind",
      title: "Remind me later",
      subtitle: "Pick when this thread comes back",
      shortcut: "remindLater",
      icon: <Icon name="snooze" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "suggested",
      run: () => {
        window.setTimeout(() => requestOpenRemind(id), 0);
      },
    });
    if (isSnoozed(id)) {
      commands.push({
        id: "wake-thread",
        title: "Wake now",
        subtitle: "End the remind and bring this thread back",
        icon: <Icon name="snooze" size={14} />,
        group: "thread",
        run: () => bulkUnsnooze(id),
      });
    }
    for (const preset of listSchedulePresets()) {
      const until = resolveSchedulePreset(preset);
      commands.push({
        id: `remind-${preset.id}`,
        title: `Remind · ${preset.label}`,
        subtitle: `Bring this thread back ${formatSnoozeWhen(until)}`,
        icon: <Icon name="snooze" size={14} />,
        group: "thread",
        run: () => bulkSnooze(id, until),
      });
    }
  }

  commands.push({
    id: "open-label",
    title: "Label",
    subtitle: "Open labels for the focused row or this thread",
    shortcut: "openLabel",
    icon: <Icon name="tag" size={14} />,
    pinned: true,
    keepFocus: true,
    group: "thread",
    run: () => {
      window.setTimeout(() => requestOpenLabel(id), 0);
    },
  });

  for (const label of state.gmailLabels) {
    const on = applied.has(label.id);
    const hotkey = state.labelHotkeys[label.id];
    commands.push({
      id: `apply-label-${label.id}`,
      title: `Label ${label.name}`,
      subtitle: on ? "Remove this label from the thread" : "Add this label to the thread",
      keys: hotkey?.key ? hotkey : undefined,
      icon: <Icon name="tag" size={14} />,
      group: "thread",
      run: () => alignLabel(currentActionIds(id), label.id, !applied.has(label.id)),
    });
  }

  return commands;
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

function buildRows(
  state: AppState,
  rawQuery: string,
  showKeyboardHelp: () => void,
  onOpenGo: () => void,
): PaletteRow[] {
  const query = rawQuery.trim();
  const commands = paletteCommands(state, showKeyboardHelp, onOpenGo)
    .map((item) => ({
      kind: "command" as const,
      item,
      score: Math.max(matchScore(item.title, query), matchScore(item.subtitle, query), matchScore(commandSearchText(item), query)),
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

function paletteCommands(state: AppState, showKeyboardHelp: () => void, onOpenGo: () => void): PaletteCommand[] {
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
    ...threadPaletteCommands(state, selected),
    {
      id: "compose",
      title: "New message",
      subtitle: "Start a new email in To",
      shortcut: "newMessage",
      icon: <Icon name="compose" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "suggested",
      run: () => actions().beginCompose(),
    },
    {
      id: "nav-unread",
      title: "Go to Unread",
      subtitle: "Show unread mail",
      shortcut: "navUnread",
      icon: <Icon name="unread" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "suggested",
      run: () => arriveAtNav({ kind: "unread" }),
    },
    ...(prefs.waitingEnabled
      ? [
          {
            id: "nav-waiting",
            title: "Go to Waiting",
            subtitle: "Threads waiting on a reply",
            shortcut: "navWaiting" as const,
            icon: <Icon name="sent" size={14} />,
            pinned: true,
            keepFocus: true,
            group: "suggested" as const,
            run: () => arriveAtNav({ kind: "waiting" }),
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
              const ids = currentActionIds(state.selectedID);
              if (ids.length > 0) bulkWaiting(ids, state.nav.kind === "waiting");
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
            shortcut: "openMessageMenu" as const,
            icon: <Icon name="more" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => requestOpenMessageMenu(), 0);
            },
          },
          {
            id: "newest-message",
            title: "Newest message",
            subtitle: "Focus the newest message in this thread",
            shortcut: "latestMessage" as const,
            icon: <Icon name="chevronDown" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => focusLatestMessage(), 0);
            },
          },
          {
            id: "toggle-message",
            title: "Expand or collapse",
            subtitle: "Toggle the quote or collapsed group on the focused message",
            shortcut: "toggleMessage" as const,
            icon: <Icon name="chevronRight" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => toggleFocusedMessage(), 0);
            },
          },
          {
            id: "toggle-all-messages",
            title: "Expand or collapse all",
            subtitle: "Expand every quote and collapsed group, or collapse them",
            shortcut: "toggleAllMessages" as const,
            icon: <Icon name="chevronDown" size={14} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => toggleAllMessages(), 0);
            },
          },
          {
            id: "open-attachment",
            title: "Open attachment",
            subtitle: "Open the first attachment on the focused message",
            shortcut: "openAttachment" as const,
            icon: <Paperclip size={14} strokeWidth={1.75} />,
            pinned: false,
            group: "suggested" as const,
            run: () => {
              window.setTimeout(() => openFocusedAttachment(), 0);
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
    {
      id: "go-menu",
      title: "Go to",
      subtitle: "Then I for Inbox, S for Sent, or comma for Settings",
      shortcut: "openGo",
      icon: <Icon name="chevronRight" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "navigate",
      run: () => onOpenGo(),
    },
    ...(prefs.inboxSortMode === "z8l"
      ? Z8L_BUCKETS.map((bucket) => ({
          id: `nav-z8l-${bucket.id}`,
          title: `Go to ${bucket.label}`,
          subtitle: bucket.detail,
          shortcut: Z8L_SHORTCUT[bucket.id],
          icon: <Icon name={bucket.id} size={14} />,
          pinned: bucket.id === "imbox",
          keepFocus: true,
          group: "navigate" as const,
          run: () => arriveAtNav({ kind: "z8l", bucket: bucket.id }),
        }))
      : TABS.map((tab) => ({
          id: `nav-tab-${tab.id}`,
          title: `Go to ${shortcutNavLabel(TAB_SHORTCUT[tab.id], "gmail") ?? tab.label}`,
          subtitle: tab.label,
          shortcut: TAB_SHORTCUT[tab.id],
          icon: <Icon name={tab.id} size={14} />,
          pinned: tab.id === "primary",
          keepFocus: true,
          group: "navigate" as const,
          run: () => arriveAtNav({ kind: "tab", tab: tab.id }),
        }))),
    ...(prefs.legacySentMailbox
      ? [
          {
            id: "nav-sent",
            title: "Go to Sent",
            subtitle: "Mail you sent",
            shortcut: "goSent" as const,
            icon: <Icon name="sent" size={14} />,
            pinned: false,
            keepFocus: true,
            group: "mailbox" as const,
            run: () => arriveAtNav({ kind: "mailbox", mailbox: "sent" }),
          },
        ]
      : []),
    ...FOLDERS.map((folder) => ({
      id: `nav-${folder.id}`,
      title: `Go to ${folder.label}`,
      subtitle: folder.label,
      shortcut: FOLDER_SHORTCUT[folder.id],
      icon: <Icon name={folder.id} size={14} />,
      pinned: folder.id === "archive" || folder.id === "spam",
      keepFocus: true,
      group: "mailbox" as const,
      run: () => arriveAtNav({ kind: "mailbox", mailbox: folder.id }),
    })),
    {
      id: "nav-snoozed",
      title: "Go to Snoozed",
      subtitle: "Threads coming back later",
      shortcut: "goSnoozed" as const,
      icon: <Icon name="snooze" size={14} />,
      pinned: false,
      keepFocus: true,
      group: "mailbox",
      run: () => arriveAtNav({ kind: "snoozed" }),
    },
    {
      id: "nav-scheduled",
      title: "Go to Scheduled",
      subtitle: "Messages waiting to send",
      shortcut: "goScheduled" as const,
      icon: <Icon name="schedule" size={14} />,
      pinned: false,
      keepFocus: true,
      group: "mailbox",
      run: () => arriveAtNav({ kind: "scheduled" }),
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
      title: "Go to Settings",
      subtitle: "Open settings",
      shortcut: "openSettings",
      icon: <Settings size={14} strokeWidth={1.75} />,
      pinned: true,
      keepFocus: true,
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
      id: "focus-previous-surface",
      title: "Previous surface",
      subtitle: "Focus mailbox, list, thread, or inspector",
      shortcut: "focusPreviousSurface",
      icon: <Icon name="chevronLeft" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "view",
      run: () => {
        window.setTimeout(() => focusAdjacentSurface(-1), 0);
      },
    },
    {
      id: "focus-next-surface",
      title: "Next surface",
      subtitle: "Focus mailbox, list, thread, or inspector",
      shortcut: "focusNextSurface",
      icon: <Icon name="chevronRight" size={14} />,
      pinned: true,
      keepFocus: true,
      group: "view",
      run: () => {
        window.setTimeout(() => focusAdjacentSurface(1), 0);
      },
    },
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
