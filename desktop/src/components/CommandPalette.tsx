import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useCacheUncached, useLocalSearch } from "../localSearch/useLocalSearch.ts";
import { sendLocalClick } from "../localSearch/port.ts";
import { toLocalMail, type LocalMail } from "../localSearch/toPaletteMail.ts";
import { createPortal } from "react-dom";
import { AppWindow, Bell, BellOff, Baseline, Bold, Check, Clock, Copy, FileCode, Forward, Italic, Keyboard, Link2, MailMinus, Moon, Monitor, Paperclip, Pencil, Quote, Redo2, RefreshCw, Reply, ReplyAll, Settings, MessageSquare, Star, Ban, Printer, FileDown, Sun, Trash2, Type, Underline, Undo2, Users } from "lucide-react";
import { AppleIntelligenceIcon } from "./AppleIntelligenceIcon";
import { appleIntelligenceFeatureEnabled } from "../appleIntelligencePrefs";
import { attachmentPreviewSrc, filesInMessages, uniqueFilesNow } from "./AttachmentViews";
import { FILE_TYPES, FILE_TYPE_LABEL, FILE_TYPE_NOUN, fileSearchErrorText, parseFileQuery, searchFiles, withType, withoutTypeToken, type FileHit } from "../fileSearch.ts";
import { useRemoteFiles } from "../fileSearchRemote.ts";
import { getAttachmentHashes, useAttachmentHashes } from "../attachmentHashStore.ts";
import { FileHitThumb, SearchAttachmentPreview, fileHitMeta, highlightName } from "./FileSearchViews";
import { revealAttachmentWhenOpen } from "../attachmentDedupeState";
import { allowReplyFieldFocus } from "../replyFocus";
import {
  getAppPrefs,
  isThreadMuted,
  patchAppPrefs,
  PREVIEW_LENGTHS,
  requestDesktopNotifications,
  toggleConversationList,
  toggleInspector,
  toggleSidebar,
  MODIFIED_SEND_ACTIONS,
  THREAD_DOUBLE_CLICKS,
  THREAD_MIDDLE_CLICKS,
  WAITING_DISMISS_CONTROLS,
  patchThreadListPrefs,
  setThreadListPreset,
} from "../appPrefs";
import { THREAD_LIST_PRESET_COPY, THREAD_LIST_PRESET_ORDER, THREAD_LIST_UNREAD } from "../threadListSettings";
import { getShowTrafficLights, setShowTrafficLights } from "../chrome";
import { currentVerticalOn, toggleVerticalFromShortcut, useVerticalLayout } from "../verticalSession";
import { dispatchInspectorCommand, requestInspectorFocus } from "../inspectorFocus";
import { conversationTitle, relativeListTime } from "../format";
import { labelDisplayPath } from "../labelTree";
import { selfEmailSet } from "../person";
import { HubSpotIcon, Icon } from "../icons";
import { requestOpenConversationActions, requestOpenLabel, requestOpenMove, requestOpenRemind, requestThreadCommand } from "../conversationActions";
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
  emptyListedFolder,
  extendFocusedSelection,
  selectAllVisibleRows,
  toggleFocusedRow,
} from "../threadBulk";
import { useThreadMultiSelect } from "../threadMultiSelect";
import {
  paletteContextLabel,
  readPaletteRecent,
  recentRank,
  rememberPaletteCommand,
  mailRowScore,
  scoreFields,
} from "../commandPaletteMatch";
import {
  MAIL_SEARCH_RECENT_LIMIT,
  emailCompletion,
  mailMatches,
  mailOperatorSuggestions,
  mailSearchDirectory,
  readRecentSearches,
  rememberRecentSearch,
  replaceActiveToken,
  tokenizeMailQuery,
  type MailSuggestion,
} from "../mailSearch";
import { recentSearchPreview } from "../uiPreview";
import { listSavedSearches, saveSearch } from "../savedSearches";
import { getLibrary, setLibrary } from "../signatureStore";
import { assignmentFor, setAssignment, type SigAssignment } from "../signatureLibrary";
import { getTheme, setTheme, type Theme } from "../theme";
import { COPY_SHORTCUT_TARGETS, copyForShortcut } from "../copyLinks";
import { popOutThread } from "../popThread";
import { runUnsubscribe } from "../unsubscribe";
import { unsubscribeHint, unsubscribeTarget } from "../unsubscribeLinks";
import { THREAD_WIDTHS } from "../threadDisplay";
import {
  dispatchMessageAction,
  focusLatestMessage,
  focusMessageByDelta,
  forwardFocusedMessage,
  openFocusedAttachment,
  replyToFocusedMessage,
  requestOpenMessageMenu,
  toggleAllMessages,
  toggleFocusedMessage,
} from "../messageFocus";
import { focusAdjacentSurface, focusMailSurface, focusReadingAfterThreadChange, focusSelectedListRow, surfaceOf } from "../surfaceFocus";
import { listSchedulePresets, resolveSchedulePreset } from "../schedulePresets";
import { formatSnoozeWhen, isSnoozed } from "../snooze";
import { selectNodeContents } from "../threadCopy";
import { findHitsInThreads } from "../threadFind";
import { getWorkspaceFind, openWorkspaceFind, stepWorkspaceFind, visibleThreadIDs } from "../workspaceFind";
import { rememberFindOpener } from "./ThreadFindBar";
import {
  eventMatchesBinding,
  getBinding,
  type ShortcutBinding,
  type ShortcutId,
  useShortcutBindings,
} from "../shortcuts";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { focusLatestActionToast } from "./ActionToasts";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState, SurfaceHint } from "./EmptyState";
import { goSequenceParts, goTargetForShortcut, type GoContext } from "../goTo";
import { requestComposerCommand, type ComposerCommand } from "../composerCommands";
import { arriveAtNav } from "../mailboxLanding";
import { sidebarUserLabels } from "../todo";
import { useActivePlugins, type ActivePlugins } from "../pluginActive";
import { requestSettingsNav } from "../settingsKeyboard";
import { defaultInboxNav, shortcutNavLabel } from "../inboxSort";
import { SETTINGS_FINDS, settingsFindId } from "../settingsKeyboard";
import { settingsSectionLabel } from "./SettingsSidebar";
import {
  actions,
  conversationWaitingStatus,
  FOLDERS,
  listedConversations,
  TABS,
  useAppState,
  type AppState,
  type SettingsSection,
} from "../store";
import { desktopAPI } from "../desktopApi";
import type { Conversation, InboxTab } from "../types";

const PALETTE_CATEGORIES: { id: InboxTab; label: string }[] = [
  { id: "primary", label: "Primary" },
  { id: "social", label: "Social" },
  { id: "promotions", label: "Promotions" },
  { id: "updates", label: "Updates" },
  { id: "forums", label: "Forums" },
];

function paletteStoreAction(name: string): ((...args: unknown[]) => unknown) | null {
  const fn = (actions() as Record<string, unknown>)[name];
  return typeof fn === "function" ? (fn as (...args: unknown[]) => unknown) : null;
}

function applyInboxCategory(id: string, tab: InboxTab): void {
  const store = paletteStoreAction("setInboxCategory");
  if (store) {
    void store(id, tab);
    return;
  }
  void desktopAPI()?.setInboxCategory?.(id, tab);
}

function applyRouteSender(email: string, tab: InboxTab, conversationID: string): void {
  const store = paletteStoreAction("routeSender");
  if (store) {
    void store(email, { kind: "category", tab }, conversationID);
    return;
  }
  applyInboxCategory(conversationID, tab);
  void desktopAPI()?.categorizeSender?.(email, tab);
}

function applyImportant(id: string, important: boolean): void {
  const store = paletteStoreAction("setImportant");
  if (store) {
    void store(id, important);
    return;
  }
  void desktopAPI()?.setImportant?.(id, important);
}

function paletteSender(conversation: Conversation, messages: { from: string; fromSelf?: boolean }[]): string | null {
  const inbound = [...messages].reverse().find((message) => !message.fromSelf && message.from.trim());
  if (inbound?.from) return inbound.from;
  if (conversation.lastFrom?.trim()) return conversation.lastFrom;
  return conversation.participantEmails[0] ?? null;
}

type PaletteGroup = "searches" | "recent" | "filters" | "context" | "navigate" | "inspector" | "compose" | "view" | "settings" | "thread" | "labels" | "mail" | "files";

type PaletteCommand = {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: ShortcutId;
  /** Second key of a G then key jump, when this command has no shortcut id. */
  sequenceKey?: string;
  keys?: ShortcutBinding;
  icon: ReactNode;
  /** Shown when the query is empty. Search still finds commands that are not on the home list. */
  home?: boolean;
  /** Leave focus where the command puts it, instead of returning to the opener. */
  keepFocus?: boolean;
  group: Exclude<PaletteGroup, "mail" | "filters" | "searches">;
  /** Extra words for search. They stay off the row. */
  keywords?: string;
  run: () => void;
};

type PaletteMail = {
  id: string;
  title: string;
  subtitle: string;
  when: string;
  conversation: Conversation;
};

type PaletteRecentSearch = {
  id: string;
  query: string;
  /** Saved-search name; absent for plain recents. */
  label?: string;
};

type PaletteRow =
  | { kind: "command"; item: PaletteCommand; titleIndexes: number[] }
  | { kind: "mail"; item: PaletteMail; titleIndexes: number[] }
  | { kind: "suggestion"; item: MailSuggestion }
  | { kind: "recentSearch"; item: PaletteRecentSearch }
  | { kind: "file"; item: FileHit }
  | { kind: "moreFiles"; item: { id: string; count: number } };

/** Files shown before “Show N more files” when the query is not file-only. */
const FILE_PREVIEW = 4;
const FILE_LIMIT = 20;

const MAIL_LIMIT = 20;

const GROUP_ORDER: PaletteGroup[] = ["searches", "recent", "filters", "context", "thread", "navigate", "inspector", "compose", "view", "settings", "labels", "mail", "files"];

const GROUP_LABEL: Record<PaletteGroup, string> = {
  searches: "Recent searches",
  recent: "Recent",
  filters: "Filters",
  context: "Thread",
  navigate: "Navigation",
  inspector: "Inspector",
  compose: "Compose",
  view: "View",
  settings: "Settings",
  thread: "Thread",
  labels: "Labels",
  mail: "Mail",
  files: "Files",
};

const COMMAND_ALIASES: Record<string, string[]> = {
  compose: ["compose", "write", "new mail", "nm"],
  "send-draft": ["send", "send message"],
  "attach-file": ["attach", "attachment", "paperclip"],
  "show-cc": ["cc", "carbon copy"],
  "show-bcc": ["bcc", "blind copy"],
  "close-composer": ["close composer", "minimize"],
  "discard-draft": ["discard", "delete draft"],
  "text-size": ["size", "heading", "paragraph", "font size"],
  "text-color": ["color", "highlight", "font color", "text color"],
  "reply-mode": ["reply mode", "reply all menu", "addressing"],
  "send-later": ["schedule", "send later", "later"],
  "hubspot-menu": ["hubspot", "crm", "tracking"],
  "archive-thread": ["done", "archive", "unarchive", "not spam"],
  "delete-thread": ["trash", "delete"],
  "spam-thread": ["junk", "spam"],
  "mark-read": ["read", "mark read"],
  "mark-unread": ["unread", "mark unread"],
  reply: ["respond"],
  "reply-all": ["reply all", "replyall"],
  forward: ["fwd", "forward"],
  settings: ["preferences", "prefs"],
  "keyboard-help": ["help", "shortcuts", "cheat sheet"],
  refresh: ["sync", "reload"],
  "go-menu": ["jump", "navigate"],
  "nav-unread": ["unread"],
  "nav-waiting": ["waiting"],
  remind: ["snooze", "later", "remind"],
  "open-label": ["tag", "label"],
  "pin-thread": ["pin", "unpin"],
  "mute-thread": ["mute", "silence"],
  "dismiss-waiting": ["waiting", "done waiting"],
  "clear-row-selection": ["deselect", "clear"],
  "rename-thread": ["rename", "title", "subject"],
  "reset-thread-title": ["reset title", "original subject"],
  "merge-thread": ["unfork", "merge"],
  "toggle-files": ["attachments", "files view"],
  "ask-grok": ["grok", "summarize"],
  "ask-muse": ["muse", "summarize"],
  "send-slack": ["slack"],
  "add-ticktick": ["ticktick", "todo", "task"],
  "copy-message": ["copy"],
  "copy-thread-link": ["link", "url", "permalink", "share"],
  "copy-message-link": ["link", "url", "permalink", "message id", "share"],
  "copy-quote": ["quote"],
  "view-raw-html": ["html", "rendered", "gmail", "raw"],
  "delete-message": ["delete message"],
  "unsend-message": ["unsend"],
  "cancel-scheduled": ["cancel send", "unschedule"],
  bold: ["bold"],
  italic: ["italic"],
  underline: ["underline"],
  "toggle-review": ["review window", "review"],
  "send-reviewed": ["send with review", "modified send", "send and archive"],
  "draft-reply": ["draft", "ai reply"],
  "toggle-notifications": ["notifications", "banners"],
  "toggle-dock-badge": ["dock", "badge"],
  "toggle-waiting-list": ["waiting list"],
  "toggle-sent-mailbox": ["sent mailbox", "legacy sent"],
  "toggle-fold-hidden-categories": ["unified inbox", "fold categories", "hidden categories"],
  "theme-light": ["light mode", "appearance"],
  "theme-dark": ["dark mode", "appearance"],
  "theme-system": ["system appearance", "auto theme"],
};

const PIN_RANK: Record<string, number> = {
  reply: 0,
  "reply-all": 1,
  forward: 2,
  "archive-thread": 3,
  "delete-thread": 4,
  "spam-thread": 5,
  "mark-read": 6,
  "mark-unread": 7,
  remind: 8,
  "open-label": 9,
  "pin-thread": 10,
  "mute-thread": 11,
  "dismiss-waiting": 12,
  "clear-row-selection": 13,
  compose: 0,
  "send-draft": 1,
  "attach-file": 2,
  "show-cc": 3,
  "show-bcc": 4,
  "close-composer": 5,
  "discard-draft": 6,
  "go-menu": 0,
  "nav-unread": 1,
  "nav-waiting": 2,
  "nav-z8l-imbox": 3,
  "nav-tab-primary": 3,
  "nav-z8l-feed": 4,
  "nav-tab-social": 4,
  "nav-z8l-paperTrail": 5,
  "nav-tab-promotions": 5,
  "nav-tab-updates": 6,
  "nav-tab-forums": 7,
  "nav-drafts": 8,
  "nav-sent": 9,
  "nav-archive": 10,
  "nav-spam": 11,
  "nav-trash": 12,
  "nav-snoozed": 13,
  "nav-scheduled": 14,
  "focus-previous-surface": 0,
  "focus-next-surface": 1,
  "toggle-inspector": 2,
  "toggle-list": 3,
  "toggle-sidebar": 4,
  refresh: 5,
  settings: 0,
  "keyboard-help": 1,
};

const TAB_SHORTCUT: Record<InboxTab, ShortcutId> = {
  primary: "navPrimary",
  social: "navSocial",
  promotions: "navPromotions",
  updates: "navUpdates",
  forums: "navForums",
};

const FOLDER_SHORTCUT: Record<(typeof FOLDERS)[number]["id"], ShortcutId> = {
  drafts: "navDrafts",
  archive: "navArchive",
  spam: "navSpam",
  trash: "navTrash",
};

const FILTER_BINDING: ShortcutBinding = { key: "enter", meta: true };
const RETURN_CLASS = "command-palette-return";
let paletteFromThread = false;

export function commandPaletteOpenedFromThread() {
  return paletteFromThread;
}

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
  paletteFromThread = surfaceOf(active) === "thread";
  if (active instanceof HTMLElement && (isReturnable(active) || active.matches("[data-message-focus]"))) return active;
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

type CommandPaletteProps = Omit<Parameters<typeof CommandPaletteView>[0], "state">;

/** Mounted only while the palette is open, so it can subscribe to the whole store without costing the closed app anything. */
const TYPE_PAUSE_MS = 160;
const EMPTY_FILES: { hits: FileHit[]; total: number } = { hits: [], total: 0 };

/** The text field. A key updates this field only. The list waits until typing pauses. */
const PaletteSearchField = memo(function PaletteSearchField({
  sync,
  settled,
  suffix,
  email,
  inputRef,
  activeId,
  onLive,
  onPaused,
}: {
  sync: { n: number; text: string };
  settled: string;
  suffix: string | null;
  email: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  activeId: string | undefined;
  onLive: (text: string) => void;
  onPaused: (text: string) => void;
}) {
  const [text, setText] = useState(sync.text);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setText(sync.text);
    onLive(sync.text);
    // `onLive` is stable. The sync counter is the signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.n]);
  useEffect(
    () => () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    },
    [],
  );
  const shown = suffix && text === settled ? suffix : null;
  return (
    <>
      <span className="command-palette-input-shell">
        <input
          ref={inputRef}
          value={text}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            onLive(next);
            if (timer.current != null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => onPaused(next), TYPE_PAUSE_MS);
          }}
          placeholder="Search mail and commands"
          spellCheck={false}
          role="combobox"
          aria-autocomplete={shown ? "both" : "list"}
          aria-expanded
          aria-controls="command-palette-list"
          aria-activedescendant={activeId}
          aria-label="Search mail and commands"
        />
        {shown ? (
          <span className="command-palette-ghost" aria-hidden="true">
            <span className="command-palette-ghost-typed">{text}</span>
            <span className="command-palette-ghost-rest">{shown}</span>
          </span>
        ) : null}
      </span>
      {shown && email ? (
        <>
          <span className="shortcut-keycap">tab</span>
          <span className="sr-only">{`Tab accepts ${email}`}</span>
        </>
      ) : text.trim() && text === settled ? (
        <span className="command-palette-search-all">
          <span>All mail</span>
        </span>
      ) : null}
    </>
  );
});

export function CommandPalette(props: CommandPaletteProps) {
  const state = useAppState();
  return <CommandPaletteView state={state} {...props} />;
}

function CommandPaletteView({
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
  const openingQuery = initialQuery || state.search;
  const [query, setQuery] = useState(openingQuery);
  const [fieldSync, setFieldSync] = useState({ n: 0, text: openingQuery });
  const liveQuery = useRef(openingQuery);
  const [active, setActive] = useState(initialActive);
  const inputRef = useRef<HTMLInputElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const seededQuery = useRef<string | null>(openingQuery);
  const multi = useThreadMultiSelect();
  const activePlugins = useActivePlugins();
  useShortcutBindings();
  const multiKey = multi.ids.join("\0");
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [preview, setPreview] = useState<FileHit | null>(null);
  const previewReturn = useRef<HTMLElement | null>(null);
  const hashes = useAttachmentHashes();
  const vertical = useVerticalLayout();
  // The field keeps each character. Search, the list, and the ghost run after a short pause.
  const local = useLocalSearch(query);
  const localHits = local.finalHits ?? local.exactHits;
  const localMail = useMemo(
    () =>
      local.ready
        ? toLocalMail(state.conversations, localHits ?? [], local.postFilters, isSnoozed, {
            query,
            messages: state.messages,
            people: state.people,
            labels: state.gmailLabels,
            selfEmails: [...selfEmailSet(state.account, state.google?.email)],
          })
        : null,
    [local.ready, localHits, local.postFilters, query, state.conversations, state.messages, state.people, state.gmailLabels, state.account, state.google],
  );
  useCacheUncached(localMail?.uncached ?? []);
  const peopleDirectory = useMemo(
    () => mailSearchDirectory(state),
    [state.people, state.conversations, state.messages],
  );
  const helpRef = useRef(onShowKeyboardHelp);
  const goRef = useRef(onOpenGo);
  helpRef.current = onShowKeyboardHelp;
  goRef.current = onOpenGo;
  const stateRef = useRef(state);
  stateRef.current = state;
  const queryKey = query.trim();
  // The command catalog allocates every icon. Build it when mail or the selection changes, not on each character.
  const commands = useMemo(
    () => paletteCommands(state, () => helpRef.current(), () => goRef.current(), multi.ids, activePlugins),
    // Callbacks are read from refs so a new function identity does not rebuild the catalog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, multiKey, vertical, activePlugins],
  );
  const [fileHeld, setFileHeld] = useState<{ key: string; hits: FileHit[]; total: number } | null>(null);
  const [mailHeld, setMailHeld] = useState<{
    key: string;
    rows: { score: number; titleIndexes: number[]; item: PaletteMail }[];
  } | null>(null);
  const needScan = Boolean(queryKey) && !local.ready;
  useEffect(() => {
    if (!queryKey) return;
    let cancel = false;
    const run = () => {
      if (cancel) return;
      const found = searchFiles(stateRef.current, queryKey, uniqueFilesNow, getAttachmentHashes());
      if (!cancel) setFileHeld({ key: queryKey, hits: found.hits, total: found.total });
    };
    const idleId = window.requestIdleCallback?.(run, { timeout: 200 });
    const timer = idleId == null ? window.setTimeout(run, 0) : 0;
    return () => {
      cancel = true;
      if (idleId != null) window.cancelIdleCallback(idleId);
      if (timer) window.clearTimeout(timer);
    };
  }, [queryKey, hashes]);
  useEffect(() => {
    if (!needScan) return;
    let cancel = false;
    const run = () => {
      if (cancel) return;
      const rows = searchMail(stateRef.current, queryKey);
      if (!cancel) setMailHeld({ key: queryKey, rows });
    };
    const idleId = window.requestIdleCallback?.(run, { timeout: 200 });
    const timer = idleId == null ? window.setTimeout(run, 0) : 0;
    return () => {
      cancel = true;
      if (idleId != null) window.cancelIdleCallback(idleId);
      if (timer) window.clearTimeout(timer);
    };
  }, [queryKey, needScan]);
  const fileFound = fileHeld?.key === queryKey ? fileHeld : EMPTY_FILES;
  const filesPending = Boolean(queryKey) && fileHeld?.key !== queryKey;
  const fallbackMail = needScan && mailHeld?.key === queryKey ? mailHeld.rows : null;
  const mailPending = needScan && mailHeld?.key !== queryKey;
  const rows = useMemo(
    () => buildRows(state, query, commands, filesExpanded, localMail, peopleDirectory, fileFound, fallbackMail),
    [state, query, commands, filesExpanded, localMail, peopleDirectory, fileFound, fallbackMail],
  );
  const fileQuery = parseFileQuery(query);
  const remoteFiles = useRemoteFiles(query, state);
  const contextLabel = useMemo(() => paletteTarget(state, multi.ids)?.label ?? "", [state, multiKey]);
  const searching = Boolean(query.trim());
  const completion = useMemo(() => emailCompletion(query, peopleDirectory), [query, peopleDirectory]);
  const activeIndex = rows.length === 0 ? 0 : Math.min(active, rows.length - 1);

  useEffect(() => {
    const el = inputRef.current;
    el?.focus();
    if (el?.value) el.select();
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
    setFilesExpanded(false);
  }, [query]);

  // Scroll only when the active index moves — rows rebuild on every sync tick
  // and must not yank the list back while the user mouse-scrolls.
  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  // Once the user moves to a mail row, a late `final` stage keeps that row where it is.
  useEffect(() => {
    const row = rows[activeIndex];
    local.anchor.current = activeIndex > 0 && row?.kind === "mail" ? row.item.id : null;
  }, [activeIndex, rows, local.anchor]);

  const onLiveQuery = useCallback((next: string) => {
    liveQuery.current = next;
  }, []);
  const onPausedQuery = useCallback((next: string) => {
    startTransition(() => setQuery(next));
  }, []);
  const enterAfterFlush = useRef(false);
  const pushField = (next: string) => {
    liveQuery.current = next;
    setFieldSync((prev) => ({ n: prev.n + 1, text: next }));
    setQuery(next);
  };
  const focusQuery = (next: string) => {
    pushField(next);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const end = next.length;
      el.setSelectionRange(end, end);
    });
  };

  const applyQuery = (next: string) => {
    const trimmed = next.trim();
    if (!trimmed) return;
    rememberRecentSearch(trimmed);
    actions().showSearchResultsList();
    actions().searchGmail(trimmed);
    onClose({ restore: false });
    window.setTimeout(() => {
      const row = document.querySelector<HTMLElement>(".list-pane .conv-row, .list-pane .pin-cell");
      if (row) {
        row.focus({ preventScroll: true });
        return;
      }
      document.querySelector<HTMLElement>(".list-pane .empty-connect, .list-pane [data-clear-search]")?.focus();
    }, 0);
  };

  const run = (index: number) => {
    const row = rows[index];
    if (!row) return;
    if (row.kind === "suggestion") {
      focusQuery(replaceActiveToken(query, row.item.insert));
      return;
    }
    if (row.kind === "recentSearch") {
      focusQuery(row.item.query);
      return;
    }
    if (row.kind === "moreFiles") {
      setFilesExpanded(true);
      return;
    }
    if (row.kind === "file") {
      if (query.trim()) rememberRecentSearch(query);
      previewReturn.current = inputRef.current;
      setPreview(row.item);
      return;
    }
    if (row.kind === "command" && row.item.id === "search-mail") {
      focusQuery("");
      return;
    }
    if (query.trim()) rememberRecentSearch(query);
    onClose(row.kind === "command" && row.item.keepFocus ? { restore: false } : undefined);
    if (row.kind === "command") {
      rememberPaletteCommand(row.item.id);
      row.item.run();
    } else {
      // Local-only click feedback for search ranking.
      if (local.ready && query.trim()) {
        sendLocalClick({
          q: query,
          conversationId: row.item.conversation.id,
          gmailThreadId: row.item.conversation.gmailThreadID ?? "",
          fromAddr:
            paletteSender(row.item.conversation, state.messages[row.item.conversation.id] ?? []) ?? undefined,
          rank: index,
        });
      }
      actions().openConversation(row.item.conversation.id);
    }
  };

  useEffect(() => {
    if (!enterAfterFlush.current) return;
    enterAfterFlush.current = false;
    run(0);
  }, [query, rows]);

  const activeRow = rows[activeIndex];
  const activeId = activeRow ? rowDomId(activeRow) : undefined;
  const canClear = searching && rows.length === 0;
  const filterQuery = queryToApply(query, activeRow);

  const goToFile = (hit: FileHit) => {
    if (query.trim()) rememberRecentSearch(query);
    onClose({ restore: false });
    actions().openConversation(hit.conversation.id);
    revealAttachmentWhenOpen(hit.message.id, hit.file.id);
  };
  const setType = (type: (typeof FILE_TYPES)[number] | null) => focusQuery(withType(query, type));
  const typeEmpty = rows.length === 0 && Boolean(fileQuery.type);
  const scanPending = searching && rows.length === 0 && (filesPending || mailPending);
  // Nothing found yet, and Gmail may still have it: wait instead of saying “No matches”.
  const remoteLoading = remoteFiles.status === "loading" && rows.length === 0;
  const remoteFailed = remoteFiles.status === "error" && rows.length === 0;
  const typeNamed = fileQuery.type
    ? `No ${FILE_TYPE_NOUN[fileQuery.type]}${fileQuery.terms.length ? ` named \u201c${fileQuery.terms.join(" ")}\u201d` : ""}`
    : "";
  // "In Gmail" only when Gmail answered this query. After an error, say why and what was searched.
  const emptyDetail = remoteFailed
    ? `${fileSearchErrorText(remoteFiles.error)} ${typeNamed ? `${typeNamed} in mail on this Mac.` : "Nothing in mail on this Mac matches."}`
    : typeNamed && rows.length === 0
      ? `${typeNamed}${remoteFiles.answered ? ", here or in Gmail." : " in mail on this Mac."}`
      : undefined;

  const clearSearch = () => {
    pushField("");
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
          if (preview) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (liveQuery.current.trim()) {
              clearSearch();
              return;
            }
            onClose();
            return;
          }
          if (e.key === "Tab") {
            e.preventDefault();
            if (!e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
              const hit = emailCompletion(liveQuery.current, peopleDirectory);
              if (hit) {
                applyQuery(hit.apply);
                return;
              }
            }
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
          if (e.key === "Enter" && eventMatchesBinding(e.nativeEvent, FILTER_BINDING)) {
            e.preventDefault();
            if (filterQuery) applyQuery(filterQuery);
            return;
          }
          if (e.key === "Enter" && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && activeRow?.kind === "file") {
            e.preventDefault();
            goToFile(activeRow.item);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            if (liveQuery.current !== query) {
              enterAfterFlush.current = true;
              pushField(liveQuery.current);
              return;
            }
            if (canClear) {
              if (typeEmpty) focusQuery(withoutTypeToken(query) + " ");
              else clearSearch();
              return;
            }
            run(activeIndex);
          }
        }}
      >
        <div className="command-palette-body">
          <label className="command-palette-search">
            <Icon name="search" size={15} />
            <PaletteSearchField
              sync={fieldSync}
              settled={query}
              suffix={completion?.suffix ?? null}
              email={completion?.email ?? null}
              inputRef={inputRef}
              activeId={activeId}
              onLive={onLiveQuery}
              onPaused={onPausedQuery}
            />
          </label>
          {rows.length === 0 ? (
            <EmptyState
              id="command-palette-list"
              className="command-palette-empty"
              tone={(scanPending || state.syncLabel || remoteLoading) && searching ? "loading" : "default"}
              title={
                (scanPending || state.syncLabel) && searching
                  ? "Looking through mail"
                  : remoteLoading && searching
                    ? FILE_SEARCH_LOADING
                    : remoteFailed && searching
                      ? FILE_SEARCH_ERROR
                      : typeEmpty
                        ? "No matching files"
                        : searching
                          ? "No matches"
                          : "Nothing to run"
              }
              detail={remoteLoading || scanPending ? undefined : emptyDetail}
              art={
                (scanPending || state.syncLabel || remoteLoading) && searching ? undefined : (
                  <EmptyIllustration name={searching ? "no-matches" : "no-shortcuts"} />
                )
              }
              hint={
                canClear && !remoteLoading && !scanPending ? (
                  <SurfaceHint
                    label={typeEmpty ? "Search all file types" : "Clear"}
                    buttonRef={clearRef}
                    onClick={typeEmpty ? () => focusQuery(withoutTypeToken(query) + " ") : clearSearch}
                  />
                ) : null
              }
            />
          ) : (
            <div className="command-palette-list" id="command-palette-list" role="listbox" aria-label="Commands and mail">
              {local.answer && local.query === query ? (
                <div className="command-palette-answer">
                  <div className="command-palette-section">Answer</div>
                  <p>{local.answer.text}</p>
                  <div className="command-palette-answer-cites">
                    {local.answer.citations.map((cite) => (
                      <button
                        key={cite.gmailThreadId}
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={() => {
                          if (query.trim()) rememberRecentSearch(query);
                          void desktopAPI()?.nerdCounter?.("search_answer_click").catch(() => undefined);
                          sendLocalClick({
                            q: query,
                            conversationId: cite.conversationId,
                            gmailThreadId: cite.gmailThreadId,
                            fromAddr: cite.fromAddr,
                            rank: 0,
                          });
                          onClose();
                          actions().openConversation(cite.conversationId);
                        }}
                      >
                        {cite.subject || "(no subject)"}
                        {cite.fromName ? ` — ${cite.fromName}` : ""}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {rows.map((row, index) => {
                const selected = index === activeIndex;
                const group = groupOf(row);
                const prev = index > 0 ? groupOf(rows[index - 1]) : null;
                const section = group !== prev ? sectionLabel(group, contextLabel) : null;
                const id = rowDomId(row);
                const copy = rowCopy(row);
                return (
                  <div key={id} className="command-palette-item">
                    {section && group === "files" ? (
                      <div className="command-palette-section is-files">
                        <span>{section}</span>
                        <span className="file-type-chips" role="group" aria-label="File type">
                          {([null, ...FILE_TYPES] as const).map((type) => (
                            <button
                              key={type ?? "all"}
                              type="button"
                              tabIndex={-1}
                              className={fileQuery.type === type ? "file-type-chip is-on" : "file-type-chip"}
                              aria-pressed={fileQuery.type === type}
                              title={type ? `Only ${FILE_TYPE_NOUN[type]} (type:${type})` : "Any file type"}
                              onMouseDown={(ev) => ev.preventDefault()}
                              onClick={() => setType(type)}
                            >
                              {type ? FILE_TYPE_LABEL[type] : "All"}
                            </button>
                          ))}
                        </span>
                      </div>
                    ) : section ? (
                      <div className={group === "context" ? "command-palette-section is-context" : "command-palette-section"}>
                        {section}
                      </div>
                    ) : null}
                    {row.kind === "file" ? (
                      <div
                        id={id}
                        ref={selected ? (activeRef as never) : undefined}
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected}
                        aria-label={`${row.item.file.filename}, ${fileHitMeta(row.item.file, row.item.sender, row.item.subject)}, ${fileWhen(row.item.message.sentAt)}`}
                        className={["command-palette-row", "is-file", selected ? "is-active" : ""].filter(Boolean).join(" ")}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => run(index)}
                      >
                        <FileHitThumb file={row.item.file} message={row.item.message} />
                        <span className="file-hit-copy">
                          <strong>{highlightName(row.item.file.filename, row.item.indexes)}</strong>
                          <em>{fileHitMeta(row.item.file, row.item.sender, row.item.subject)}</em>
                        </span>
                        {selected ? (
                          <button
                            type="button"
                            tabIndex={-1}
                            className="file-hit-go"
                            title="Go to message (Shift Return)"
                            onMouseDown={(ev) => ev.preventDefault()}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              goToFile(row.item);
                            }}
                          >
                            Go to message <span className="shortcut-keycap" aria-hidden>⇧↵</span>
                          </button>
                        ) : (
                          <span className="command-palette-when">{fileWhen(row.item.message.sentAt)}</span>
                        )}
                      </div>
                    ) : (
                    <button
                      id={id}
                      ref={selected ? activeRef : undefined}
                      type="button"
                      tabIndex={-1}
                      role="option"
                      aria-selected={selected}
                      className={[
                        "command-palette-row",
                        selected ? "is-active" : "",
                        row.kind === "command" ? "is-command" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onMouseEnter={() => setActive(index)}
                      onMouseDown={row.kind === "moreFiles" ? (ev) => ev.preventDefault() : undefined}
                      onClick={() => run(index)}
                    >
                      <span className="command-palette-icon">{rowIcon(row)}</span>
                      <span className="command-palette-copy">
                        <strong>{highlightedText(copy.title, copy.indexes)}</strong>
                        <em>{copy.subtitle}</em>
                      </span>
                      {row.kind === "mail" ? <span className="command-palette-when">{row.item.when}</span> : null}
                    </button>
                    )}
                    {group === "files" && remoteFiles.status !== "idle" && (index === rows.length - 1 || groupOf(rows[index + 1]) !== "files") ? (
                      <FileSearchStatus remote={remoteFiles} />
                    ) : null}
                  </div>
                );
              })}
              {remoteFiles.status !== "idle" && !rows.some((row) => groupOf(row) === "files") ? <FileSearchStatus remote={remoteFiles} /> : null}
            </div>
          )}
          <div className="sr-only" role="status" aria-live="polite">
            {remoteFiles.status === "loading"
              ? FILE_SEARCH_LOADING
              : remoteFiles.status === "error"
                ? `${FILE_SEARCH_ERROR}. ${fileSearchErrorText(remoteFiles.error)}`
                : ""}
          </div>
        </div>
      </div>
      {preview ? (
        <SearchAttachmentPreview
          attachment={preview.file}
          message={preview.message}
          src={attachmentPreviewSrc(preview.file, preview.message)}
          returnFocus={previewReturn.current}
          onGoToMessage={() => {
            const hit = preview;
            setPreview(null);
            goToFile(hit);
          }}
          onClose={() => {
            setPreview(null);
            window.requestAnimationFrame(() => inputRef.current?.focus());
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}

const FILE_SEARCH_LOADING = "Checking Gmail for older files…";
const FILE_SEARCH_ERROR = "Couldn’t check Gmail for older files";

/**
 * One quiet line under the last file while Gmail is checked, or when it could not be (with the reason).
 * Screen readers get the same words from the live region, so this line is hidden from them.
 */
function FileSearchStatus({ remote }: { remote: { status: "idle" | "loading" | "error"; error: string | null } }) {
  const failed = remote.status === "error";
  return (
    <div className={failed ? "file-hit-status is-error" : "file-hit-status"} aria-hidden>
      {failed ? null : <span className="file-hit-status-dot" />}
      {failed ? (
        <>
          <span>{FILE_SEARCH_ERROR}.</span>
          <span className="file-hit-status-reason">{fileSearchErrorText(remote.error)}</span>
        </>
      ) : (
        FILE_SEARCH_LOADING
      )}
    </div>
  );
}

/** Files span years, so an older year is spelled out: “Dec 9, 2024”. */
function fileWhen(iso: string): string {
  const d = new Date(iso);
  if (d.getFullYear() === new Date().getFullYear()) return relativeListTime(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function rowDomId(row: PaletteRow): string {
  if (row.kind === "file") return `command-palette-file-${row.item.key.replace(/[^a-z0-9-]/gi, "-")}`;
  if (row.kind === "moreFiles") return "command-palette-more-files";
  if (row.kind === "suggestion") return `command-palette-suggest-${row.item.id}`;
  if (row.kind === "recentSearch") return `command-palette-recent-search-${row.item.id}`;
  const base = row.kind === "command" ? `command-palette-cmd-${row.item.id}` : `command-palette-mail-${row.item.id}`;
  return row.kind === "command" && row.item.group === "recent" ? `${base}-recent` : base;
}

function rowCopy(row: PaletteRow): { title: string; subtitle: string; indexes: number[] } {
  if (row.kind === "file") return { title: row.item.file.filename, subtitle: "", indexes: row.item.indexes };
  if (row.kind === "moreFiles") return { title: `Show ${row.item.count} more files`, subtitle: "", indexes: [] };
  if (row.kind === "suggestion") return { title: row.item.title, subtitle: row.item.subtitle, indexes: [] };
  if (row.kind === "recentSearch") return { title: row.item.label ?? row.item.query, subtitle: row.item.label ? `Saved search · ${row.item.query}` : "Recent search", indexes: [] };
  return { title: row.item.title, subtitle: row.item.subtitle, indexes: row.titleIndexes };
}

function rowIcon(row: PaletteRow): ReactNode {
  if (row.kind === "file") return null;
  if (row.kind === "moreFiles") return <Icon name="chevronDown" size={14} />;
  if (row.kind === "command") return row.item.icon;
  if (row.kind === "suggestion") return <Icon name={row.item.icon} size={14} />;
  if (row.kind === "recentSearch") return <Icon name="search" size={14} />;
  return <Icon name="mailOpen" size={14} />;
}

function queryToApply(query: string, row: PaletteRow | undefined): string {
  const typed = query.trim();
  if (typed) {
    if (row?.kind === "suggestion") return replaceActiveToken(query, row.item.insert).trim();
    return typed;
  }
  if (row?.kind === "recentSearch") return row.item.query.trim();
  return "";
}

function sectionLabel(group: PaletteGroup, contextLabel: string): string {
  if (group === "context" && contextLabel) return contextLabel;
  return GROUP_LABEL[group];
}

function highlightedText(text: string, indexes: number[]): ReactNode {
  if (indexes.length === 0) return text;
  const marks = new Set(indexes);
  const nodes: ReactNode[] = [];
  let buffer = "";
  let marking = false;
  const flush = (key: string) => {
    if (!buffer) return;
    nodes.push(marking ? <span key={key} className="command-palette-hit">{buffer}</span> : buffer);
    buffer = "";
  };
  for (let i = 0; i < text.length; i++) {
    const next = marks.has(i);
    if (next !== marking) flush(`h-${i}`);
    marking = next;
    buffer += text[i];
  }
  flush("end");
  return nodes;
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

function commandSearchText(item: PaletteCommand): string {
  return commandSequence(item).join(" ");
}

function focusReply(id: string, mode: "reply" | "replyAll") {
  allowReplyFieldFocus();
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

function paletteTarget(state: AppState, multiIds: string[]): {
  ids: string[];
  conversations: Conversation[];
  anchor: Conversation | null;
  label: string;
} | null {
  const byId = new Map(state.conversations.map((conversation) => [conversation.id, conversation]));
  const selected = state.selectedID ? byId.get(state.selectedID) ?? null : null;
  const multi = multiIds.map((id) => byId.get(id)).filter((conversation): conversation is Conversation => Boolean(conversation));
  const self = selfEmailSet(state.account);
  if (multi.length > 1) {
    const anchor = selected && multi.some((conversation) => conversation.id === selected.id) ? selected : multi[0] ?? null;
    return {
      ids: multi.map((conversation) => conversation.id),
      conversations: multi,
      anchor,
      label: paletteContextLabel(multi.length, anchor ? conversationTitle(anchor, state.people, self) : ""),
    };
  }
  const one = multi[0] ?? selected;
  if (!one) return null;
  return {
    ids: [one.id],
    conversations: [one],
    anchor: one,
    label: paletteContextLabel(1, conversationTitle(one, state.people, self)),
  };
}

function threadPaletteCommands(state: AppState, multiIds: string[], active: ActivePlugins): PaletteCommand[] {
  const target = paletteTarget(state, multiIds);
  const selected = target?.anchor ?? null;
  const id = selected?.id ?? null;
  const count = target?.ids.length ?? 0;
  const single = count <= 1;
  const commands: PaletteCommand[] = [
    {
      id: "undo",
      title: "Undo last action",
      subtitle: "Undo the last archive, move, label, snooze, pin, or send",
      shortcut: "undo",
      icon: <Undo2 size={14} strokeWidth={1.75} />,
      home: true,
      group: "thread",
      run: () => actions().undoMailbox(),
    },
    {
      id: "focus-toast",
      title: "Focus latest toast",
      subtitle: "Move to the newest toast",
      shortcut: "focusToast",
      icon: <Keyboard size={14} strokeWidth={1.75} />,
      home: true,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => focusLatestActionToast(), 0);
      },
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
      group: "thread",
      run: () => extendFocusedSelection(-1, id),
    },
    {
      id: "select-all-visible",
      title: "Select all",
      subtitle: "Select every thread in the current list",
      shortcut: "selectAllVisible",
      icon: <Check size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "thread",
      run: () => selectAllVisibleRows(id),
    },
    ...(state.nav.kind === "mailbox" &&
    (state.nav.mailbox === "spam" || state.nav.mailbox === "trash") &&
    listedConversations().length > 0
      ? [
          {
            id: "empty-folder",
            title: state.nav.mailbox === "spam" ? "Empty Spam" : "Empty Trash",
            subtitle:
              state.nav.mailbox === "spam"
                ? "Move every thread in Spam to Trash"
                : "Delete every thread in Trash forever",
            icon: <Trash2 size={14} strokeWidth={1.75} />,
            group: "thread" as const,
            run: () => emptyListedFolder(),
          } satisfies PaletteCommand,
        ]
      : []),
    {
      id: "clear-row-selection",
      title: "Clear selection",
      subtitle: count > 1 ? "Drop the checked rows" : "Drop the checked rows. The open thread stays put.",
      shortcut: "clearRowSelection",
      icon: <Icon name="close" size={14} />,
      keepFocus: true,
      home: count > 1,
      group: count > 1 ? "context" : "thread",
      run: () => clearRowSelection(id),
    },
  ];

  if (!selected || !id) return commands;

  const mailbox = selected.mailbox;
  const canRemind = mailbox !== "trash" && mailbox !== "spam";
  const muted = isThreadMuted(id);
  const unsub =
    mailbox === "sent" || mailbox === "drafts"
      ? null
      : unsubscribeTarget(state.messages[id] ?? [], state.people, state.google?.email);
  const applied = new Set(selected.userLabelIDs ?? []);

  commands.push(
    {
      id: "reply",
      title: "Reply",
      subtitle: "Focus the reply field on the open thread",
      shortcut: "focusReply",
      icon: <Reply size={14} strokeWidth={1.75} />,
      home: single,
      keepFocus: true,
      group: single ? "context" : "thread",
      run: () => focusReply(id, "reply"),
    },
    {
      id: "reply-all",
      title: "Reply all",
      subtitle: "Reply all from the list or the open thread",
      shortcut: "replyAll",
      icon: <ReplyAll size={14} strokeWidth={1.75} />,
      home: single,
      keepFocus: true,
      group: single ? "context" : "thread",
      run: () => focusReply(id, "replyAll"),
    },
    {
      id: "forward",
      title: "Forward",
      subtitle: "Forward from the list or the open thread",
      shortcut: "forwardMessage",
      icon: <Forward size={14} strokeWidth={1.75} />,
      home: single,
      keepFocus: true,
      group: single ? "context" : "thread",
      run: () => {
        window.setTimeout(() => forwardFocusedMessage(), 0);
      },
    },
    ...(single
      ? [
          {
            id: "open-contact-page",
            title: "Open contact page",
            subtitle: "History, files, links, and private notes for this thread's contact",
            icon: <Users size={14} strokeWidth={1.75} />,
            group: "context",
            run: () => {
              const self = selfEmailSet(state.account, state.google?.email);
              const other = selected.participantEmails.find(
                (email) => !self.has(email.trim().toLowerCase()),
              );
              if (other) actions().openContactPage(other);
            },
          } satisfies PaletteCommand,
        ]
      : []),
    {
      id: "next-conversation",
      title: "Next conversation",
      subtitle: "Open the next thread. Stay in the reading pane when you are already there",
      shortcut: "nextConversation",
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        const fromThread = commandPaletteOpenedFromThread();
        actions().selectRelative(1);
        if (fromThread) focusReadingAfterThreadChange();
        else focusSelectedListRow();
      },
    },
    {
      id: "previous-conversation",
      title: "Previous conversation",
      subtitle: "Open the previous thread. Stay in the reading pane when you are already there",
      shortcut: "previousConversation",
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      group: "thread",
      run: () => {
        const fromThread = commandPaletteOpenedFromThread();
        actions().selectRelative(-1);
        if (fromThread) focusReadingAfterThreadChange();
        else focusSelectedListRow();
      },
    },
  );

  if (mailbox === "spam") {
    commands.push({
      id: "archive-thread",
      title: "Not spam",
      subtitle: count > 1 ? "Mark the selection as not spam" : "Mark this thread as not spam",
      shortcut: "spam",
      icon: <Icon name="spam" size={14} />,
      home: true,
      group: "context",
      run: () => bulkSpam(currentActionIds(id)),
    });
  } else if (mailbox === "archive") {
    commands.push({
      id: "archive-thread",
      title: "Unarchive",
      subtitle: count > 1 ? "Restore the selection to the inbox" : "Restore this thread to the inbox",
      shortcut: "archive",
      icon: <Icon name="archive" size={14} />,
      home: true,
      group: "context",
      run: () => bulkArchive(currentActionIds(id)),
    });
  } else if (mailbox !== "trash") {
    commands.push({
      id: "archive-thread",
      title: "Archive",
      subtitle: count > 1 ? "Archive the selection" : "Archive this thread",
      shortcut: "archive",
      icon: <Icon name="archive" size={14} />,
      home: true,
      group: "context",
      run: () => bulkArchive(currentActionIds(id)),
    });
  }

  const unreadCount = target?.conversations.filter((conversation) => conversation.unread).length ?? 0;
  const readCount = (target?.conversations.length ?? 0) - unreadCount;
  if (unreadCount > 0) {
    commands.push({
      id: "mark-read",
      title: "Mark as read",
      subtitle: count > 1 ? "Clear the unread mark on the selection" : "Clear the unread mark",
      shortcut: "markRead",
      icon: <Icon name="mailOpen" size={14} />,
      home: true,
      group: "context",
      run: () => bulkMarkRead(currentActionIds(id)),
    });
  }
  if (readCount > 0) {
    commands.push({
      id: "mark-unread",
      title: "Mark as unread",
      subtitle: count > 1 ? "Keep the selection unread" : "Keep this thread unread",
      shortcut: "markUnread",
      icon: <Icon name="unread" size={14} />,
      home: true,
      group: "context",
      run: () => bulkMarkUnread(currentActionIds(id)),
    });
  }

  if (mailbox !== "trash" && mailbox !== "spam") {
    commands.push({
      id: "spam-thread",
      title: "Move to spam",
      subtitle: count > 1 ? "Send the selection to Spam" : "Send this thread to Spam",
      shortcut: "spam",
      icon: <Icon name="spam" size={14} />,
      home: true,
      group: "context",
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
      home: true,
      group: "context",
      run: () => alignPin(currentActionIds(id), id),
    },
    {
      id: "mute-thread",
      title: muted ? "Unmute notifications" : "Mute notifications",
      subtitle: muted ? "Allow banners for this thread again" : "Silence banners for this thread",
      shortcut: "toggleMute",
      icon: muted ? <Bell size={14} strokeWidth={1.75} /> : <BellOff size={14} strokeWidth={1.75} />,
      home: true,
      group: "context",
      run: () => alignMute(currentActionIds(id), id),
    },
    {
      id: "star-thread",
      title: selected.starred ? "Unstar" : "Star",
      subtitle: "Syncs to Gmail's starred label",
      icon: <Star size={14} strokeWidth={1.75} />,
      home: true,
      group: "context",
      run: () => actions().toggleStar(id),
    },
    {
      id: "important-thread",
      title: selected.important ? "Not important" : "Mark as important",
      subtitle: "Syncs to Gmail's important label",
      icon: <Star size={14} strokeWidth={1.75} />,
      home: true,
      group: "context",
      run: () => applyImportant(id, !selected.important),
    },
    ...PALETTE_CATEGORIES.filter((tab) => (selected.inboxTab || "primary") !== tab.id).map((tab) => ({
      id: `category-${tab.id}`,
      title: `Move to ${tab.label}`,
      subtitle: "Change this thread's Gmail inbox category",
      icon: <Icon name={tab.id} size={14} />,
      group: "context" as const,
      run: () => applyInboxCategory(id, tab.id),
    })),
    ...(paletteSender(selected, state.messages[id] ?? [])
      ? PALETTE_CATEGORIES.map((tab) => ({
          id: `categorize-sender-${tab.id}`,
          title: `All mail from this sender to ${tab.label}`,
          subtitle: "Move this conversation and route future mail from this sender",
          icon: <Icon name={tab.id} size={14} />,
          group: "context" as const,
          run: () => {
            const sender = paletteSender(selected, state.messages[id] ?? []);
            if (sender) applyRouteSender(sender, tab.id, id);
          },
        }))
      : []),
    {
      id: "block-sender",
      title: "Block sender",
      subtitle: "Delete future mail from this sender (Gmail filter)",
      icon: <Ban size={14} strokeWidth={1.75} />,
      group: "context",
      run: () => void actions().blockSender(id),
    },
    {
      id: "print-thread",
      title: "Print thread",
      subtitle: "Print this conversation",
      icon: <Printer size={14} strokeWidth={1.75} />,
      group: "context",
      run: () => void actions().exportThread(id, "print"),
    },
    {
      id: "export-eml",
      title: "Export as .eml",
      subtitle: "Save this thread as an email file",
      icon: <FileDown size={14} strokeWidth={1.75} />,
      group: "context",
      run: () => void actions().exportThread(id, "eml"),
    },
    {
      id: "export-pdf",
      title: "Export as PDF",
      subtitle: "Save this thread as a PDF",
      icon: <FileDown size={14} strokeWidth={1.75} />,
      group: "context",
      run: () => void actions().exportThread(id, "pdf"),
    },
    {
      id: "remind-if-no-reply",
      title: "Remind if no reply in 3 days",
      subtitle: "Resurface this thread if nobody answers",
      icon: <Clock size={14} strokeWidth={1.75} />,
      group: "context",
      run: () => actions().remindIfNoReply(id, 3),
    },
    ...(unsub
      ? [
          {
            id: "unsubscribe-thread",
            title: `Unsubscribe from ${unsub.sender}`,
            subtitle: unsubscribeHint(unsub),
            icon: <MailMinus size={14} strokeWidth={1.75} />,
            group: "context" as const,
            run: () => void runUnsubscribe(unsub, id),
          },
        ]
      : []),
    {
      id: "delete-thread",
      title: mailbox === "trash" ? "Delete forever" : "Delete",
      subtitle: mailbox === "trash" ? "Remove this thread permanently" : "Move this thread to Trash",
      shortcut: "trash",
      icon: <Icon name="trash" size={14} />,
      home: true,
      group: "context",
      run: () => bulkTrash(currentActionIds(id)),
    },
  );

  if (canRemind) {
    commands.push({
      id: "remind",
      title: "Remind me later",
      subtitle: "Pick a preset or type a time like tomorrow or 2h",
      shortcut: "remindLater",
      icon: <Icon name="snooze" size={14} />,
      home: single,
      keepFocus: true,
      group: single ? "context" : "thread",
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

  commands.push(
    {
      id: "open-label",
      title: "Label",
      subtitle: "Filter labels, toggle with Space, apply with Enter",
      shortcut: "openLabel",
      icon: <Icon name="tag" size={14} />,
      home: true,
      keepFocus: true,
      group: "context",
      run: () => {
        window.setTimeout(() => requestOpenLabel(id), 0);
      },
    },
    {
      id: "move-thread",
      title: "Move",
      subtitle: "Choose Inbox, Archive, Spam, or Trash",
      shortcut: "moveToFolder",
      icon: <Icon name="folder" size={14} />,
      home: true,
      keepFocus: true,
      group: "context",
      run: () => {
        window.setTimeout(() => requestOpenMove(id), 0);
      },
    },
  );

  for (const label of sidebarUserLabels(state.gmailLabels)) {
    const on = applied.has(label.id);
    const hotkey = state.labelHotkeys[label.id];
    commands.push({
      id: `apply-label-${label.id}`,
      title: `Label ${labelDisplayPath(label.name)}`,
      subtitle: on ? "Remove this label from the thread" : "Add this label to the thread",
      keys: hotkey?.key ? hotkey : undefined,
      icon: <Icon name="tag" size={14} />,
      group: "thread",
      run: () => alignLabel(currentActionIds(id), label.id, !applied.has(label.id)),
    });
  }

  const laterMessage = (action: Parameters<typeof dispatchMessageAction>[0]) => () => {
    window.setTimeout(() => dispatchMessageAction(action), 0);
  };
  const laterThread = (command: Parameters<typeof requestThreadCommand>[0]) => () => {
    window.setTimeout(() => requestThreadCommand(command), 0);
  };

  commands.push(
    {
      id: "rename-thread",
      title: "Rename thread",
      subtitle: "Edit the name in place. Only you see it.",
      icon: <Pencil size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "thread",
      run: laterThread("rename"),
    },
    ...(id && filesInMessages(state.messages[id] ?? []).length
      ? [
          {
            id: "toggle-files",
            title: "Show attachments",
            subtitle: "Switch the reading pane between messages and files",
            icon: <Paperclip size={14} strokeWidth={1.75} />,
            keepFocus: true,
            group: "thread" as const,
            run: laterThread("toggle-files"),
          },
        ]
      : []),
    ...(active.grok ? [
      {
        id: "ask-grok",
        title: "Ask Grok",
        subtitle: "Open Grok for this thread",
        icon: <MessageSquare size={14} strokeWidth={1.75} />,
        keepFocus: true,
        group: "thread" as const,
        shortcut: "openGrok" as const,
        run: laterThread("grok"),
      },
    ] : []),
    ...(active.muse ? [
      {
        id: "ask-muse",
        title: "Ask Muse",
        subtitle: "Open Muse for this thread",
        icon: <MessageSquare size={14} strokeWidth={1.75} />,
        keepFocus: true,
        group: "thread" as const,
        shortcut: "openMuse" as const,
        run: laterThread("muse"),
      },
    ] : []),
    ...(active.slack ? [
      {
        id: "send-slack",
        title: "Send to Slack",
        subtitle: "Share this thread in Slack",
        icon: <Icon name="sent" size={14} />,
        keepFocus: true,
        group: "thread" as const,
        shortcut: "openSlack" as const,
        run: laterThread("slack"),
      },
    ] : []),
    ...(active.linear ? [
      {
        id: "open-linear",
        title: "Linear",
        subtitle: "Open Linear for this thread",
        icon: <Icon name="todo" size={14} />,
        keepFocus: true,
        group: "thread" as const,
        shortcut: "openLinear" as const,
        run: laterThread("linear"),
      },
    ] : []),
    ...(active.ticktick ? [
      {
        id: "add-ticktick",
        title: "TickTick",
        subtitle: "Add this thread to TickTick",
        icon: <Icon name="todo" size={14} />,
        keepFocus: true,
        group: "thread" as const,
        run: laterThread("ticktick"),
      },
    ] : []),
    {
      id: "copy-message",
      title: "Copy message",
      subtitle: "Copy the focused message, or the newest one",
      icon: <Copy size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("copy"),
    },
    {
      id: "copy-thread-link",
      title: `Copy ${(COPY_SHORTCUT_TARGETS.find((item) => item.id === getAppPrefs().copyShortcutTarget) ?? COPY_SHORTCUT_TARGETS[0]).label.toLowerCase()}`,
      subtitle: "What ⇧⌘C copies. Change it under Keyboard shortcuts",
      icon: <Link2 size={14} strokeWidth={1.75} />,
      group: "thread",
      shortcut: "copyThreadLink",
      run: () => {
        if (!selected) return;
        const self = selfEmailSet(state.account);
        void copyForShortcut(getAppPrefs().copyShortcutTarget, selected, state.messages[selected.id] ?? [], self);
      },
    },
    ...(selected
      ? [
          {
            id: "pop-thread",
            title: "Pop out thread",
            subtitle: "Open this thread in its own window",
            icon: <AppWindow size={14} strokeWidth={1.75} />,
            home: true,
            group: "thread" as const,
            shortcut: "popThread" as const,
            run: () => popOutThread(selected.id),
          },
        ]
      : []),
    {
      id: "copy-message-link",
      title: "Copy message link",
      subtitle: "Gmail search link to the focused message, or the newest. Opens for anyone on the thread",
      icon: <Link2 size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("copy-link"),
    },
    {
      id: "copy-quote",
      title: "Copy as quote",
      subtitle: "Copy the focused message as a quoted reply",
      icon: <Quote size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("quote"),
    },
    {
      id: "view-raw-html",
      title: "View HTML",
      subtitle: "Open the focused message the way Gmail shows it",
      icon: <FileCode size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "thread",
      run: laterMessage("raw-html"),
    },
    {
      id: "delete-message",
      title: "Delete message",
      subtitle: "Delete the focused message",
      icon: <Trash2 size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("delete"),
    },
    {
      id: "unsend-message",
      title: "Unsend",
      subtitle: "Pull back a message that is still sending",
      icon: <Undo2 size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("unsend"),
    },
    {
      id: "cancel-scheduled",
      title: "Cancel scheduled send",
      subtitle: "Stop a message that is waiting to send",
      icon: <Clock size={14} strokeWidth={1.75} />,
      group: "thread",
      run: laterMessage("cancel-send"),
    },
  );

  if (selected.localTitle?.trim()) {
    commands.push({
      id: "reset-thread-title",
      title: "Reset to subject",
      subtitle: "Use the original subject as the thread title",
      icon: <Icon name="close" size={14} />,
      group: "thread",
      run: laterThread("reset-title"),
    });
  }
  if (selected.forkParentID) {
    commands.push({
      id: "merge-thread",
      title: "Merge back into original thread",
      subtitle: "Close this fork and return the messages",
      icon: <Icon name="fork" size={14} />,
      group: "thread",
      run: () => actions().unforkConversation(id),
    });
  }

  return commands;
}

function groupOf(row: PaletteRow): PaletteGroup {
  if (row.kind === "file" || row.kind === "moreFiles") return "files";
  if (row.kind === "mail") return "mail";
  if (row.kind === "suggestion") return "filters";
  if (row.kind === "recentSearch") return "searches";
  return row.item.group;
}

function groupRank(group: PaletteGroup): number {
  const index = GROUP_ORDER.indexOf(group);
  return index < 0 ? GROUP_ORDER.length : index;
}

function pinRank(id: string): number {
  return PIN_RANK[id] ?? 40;
}

function commandMatch(item: PaletteCommand, query: string) {
  return scoreFields(
    [
      { text: item.title, weight: 1, highlight: true },
      { text: item.subtitle, weight: 0.62 },
      { text: (COMMAND_ALIASES[item.id] ?? []).join(" "), weight: 0.92 },
      { text: commandSearchText(item), weight: 0.45 },
      { text: item.keywords ?? "", weight: 0.7 },
    ],
    query,
  );
}

function buildRows(
  state: AppState,
  rawQuery: string,
  commands: PaletteCommand[],
  filesExpanded = false,
  local: LocalMail | null = null,
  people: { name: string; email: string }[] = [],
  found: { hits: FileHit[]; total: number } = EMPTY_FILES,
  fallbackMail: { score: number; titleIndexes: number[]; item: PaletteMail }[] | null = null,
): PaletteRow[] {
  const query = rawQuery.trim();
  const fileQuery = parseFileQuery(query);
  const fileHits = found.hits;
  const recentIds = readPaletteRecent();
  const matched = commands
    .map((item) => {
      const hit = commandMatch(item, query);
      return hit ? { item, score: hit.score, titleIndexes: query ? hit.indexes : [] } : null;
    })
    .filter((entry): entry is { item: PaletteCommand; score: number; titleIndexes: number[] } => entry !== null);
  const visible = matched.filter((entry) => (query ? entry.score > 0 : Boolean(entry.item.home)));

  const suggestions: PaletteRow[] = query
    ? mailOperatorSuggestions(query, {
        people,
        labels: sidebarUserLabels(state.gmailLabels).map((label) => label.name),
        self: state.account ? { name: state.account.displayName, email: state.account.email } : null,
      }).map((item) => ({ kind: "suggestion", item }))
    : [];

  // Local search ready: rows come from the index (same row kind and limit); the in-memory scan is skipped.
  const mail = query
    ? (local ? localMailRows(state, local, query) : (fallbackMail ?? []))
        .slice(0, MAIL_LIMIT)
        .map((entry) => ({
          kind: "mail" as const,
          item: entry.item,
          score: entry.score,
          titleIndexes: entry.titleIndexes,
        }))
    : [];

  const pool = [
    ...visible.map((entry) => ({
      kind: "command" as const,
      item: entry.item,
      score: entry.score,
      titleIndexes: entry.titleIndexes,
    })),
    ...mail,
  ];
  const bestScore = new Map<PaletteGroup, number>();
  if (query) {
    for (const row of pool) {
      const group = groupOf(row);
      bestScore.set(group, Math.max(bestScore.get(group) ?? 0, row.score));
    }
  }
  const sorted = pool.sort((a, b) => {
    if (query) {
      const byBest = (bestScore.get(groupOf(b)) ?? 0) - (bestScore.get(groupOf(a)) ?? 0);
      if (byBest) return byBest;
    } else {
      const byGroup = groupRank(groupOf(a)) - groupRank(groupOf(b));
      if (byGroup) return byGroup;
    }
    if (b.score !== a.score) return b.score - a.score;
    if (a.kind === "command" && b.kind === "command") {
      const byRecent = recentRank(recentIds, a.item.id) - recentRank(recentIds, b.item.id);
      if (byRecent) return byRecent;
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

  const rows: PaletteRow[] = sorted.map((entry) =>
    entry.kind === "command"
      ? { kind: "command", item: entry.item, titleIndexes: entry.titleIndexes }
      : { kind: "mail", item: entry.item, titleIndexes: entry.titleIndexes },
  );
  if (query) {
    const cap = fileQuery.fileOnly || filesExpanded ? FILE_LIMIT : FILE_PREVIEW;
    const fileRows: PaletteRow[] = fileHits.slice(0, cap).map((item) => ({ kind: "file", item }));
    // “Show N more” counts only what it will show, up to the cap.
    const extra = Math.min(found.total, FILE_LIMIT) - cap;
    if (cap === FILE_PREVIEW && extra > 0) fileRows.push({ kind: "moreFiles", item: { id: "more", count: extra } });
    // A file operator (type:, filename:) makes this a file search: no commands or threads.
    if (fileQuery.fileOnly) return [...suggestions, ...fileRows];
    // A file-name hit outranks thread matches, so Files lead; otherwise they follow Mail.
    const filesLead = fileHits[0]?.byName === true;
    const saveRow: PaletteRow = {
      kind: "command",
      item: {
        id: "save-search",
        title: "Save this search",
        subtitle: query,
        icon: <Star size={14} strokeWidth={1.75} />,
        group: "context",
        run: () => saveSearch(query, query),
      },
      titleIndexes: [],
    };
    return filesLead
      ? [...suggestions, ...fileRows, ...rows, saveRow]
      : [...suggestions, ...rows, ...fileRows, saveRow];
  }

  const byId = new Map(matched.map((entry) => [entry.item.id, entry]));
  const recent: PaletteRow[] = [];
  const recentShown = new Set<string>();
  for (const id of recentIds) {
    const entry = byId.get(id);
    if (!entry) continue;
    recentShown.add(id);
    recent.push({ kind: "command", item: { ...entry.item, group: "recent" }, titleIndexes: [] });
  }
  const seen = new Set<string>();
  const recentSearches: PaletteRow[] = [];
  for (const saved of listSavedSearches()) {
    if (seen.has(saved.query)) continue;
    seen.add(saved.query);
    recentSearches.push({
      kind: "recentSearch",
      item: { id: saved.id, query: saved.query, label: saved.name },
    });
  }
  for (const text of [...recentSearchPreview(), ...readRecentSearches()]) {
    const trimmed = text.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    recentSearches.push({ kind: "recentSearch", item: { id: encodeURIComponent(trimmed), query: trimmed } });
    if (recentSearches.length >= MAIL_SEARCH_RECENT_LIMIT + listSavedSearches().length) break;
  }
  // Recent commands lead the home list, so they are not repeated further down it.
  const rest = rows.filter((row) => !(row.kind === "command" && recentShown.has(row.item.id)));
  return [...recentSearches, ...recent, ...rest];
}

function composerPaletteCommands(state: AppState, active: ActivePlugins): PaletteCommand[] {
  if (!state.composing && !state.selectedID) return [];
  const home = state.composing;
  const later = (command: ComposerCommand) => () => {
    window.setTimeout(() => requestComposerCommand(command), 0);
  };
  return [
    {
      id: "send-draft",
      title: "Send",
      subtitle: "Send the open draft",
      shortcut: "send",
      icon: <Icon name="compose" size={14} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("send"),
    },
    {
      id: "attach-file",
      title: "Attach file",
      subtitle: "Add a file to the open draft",
      shortcut: "attachFile",
      icon: <Paperclip size={14} strokeWidth={1.75} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("attach"),
    },
    {
      id: "show-cc",
      title: "Show Cc",
      subtitle: "Reveal Cc and move the cursor there",
      shortcut: "revealCc",
      icon: <Users size={14} strokeWidth={1.75} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("reveal-cc"),
    },
    {
      id: "show-bcc",
      title: "Show Bcc",
      subtitle: "Reveal Bcc and move the cursor there",
      shortcut: "revealBcc",
      icon: <Users size={14} strokeWidth={1.75} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("reveal-bcc"),
    },
    {
      id: "close-composer",
      title: "Close composer",
      subtitle: "Keep the draft and return to the list or message",
      icon: <Icon name="close" size={14} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("minimize"),
    },
    {
      id: "discard-draft",
      title: "Discard draft",
      subtitle: "Ask before throwing the open draft away",
      shortcut: "discardDraft",
      icon: <Trash2 size={14} strokeWidth={1.75} />,
      home,
      keepFocus: true,
      group: "compose",
      run: later("discard"),
    },
    {
      id: "text-size",
      title: "Text size",
      subtitle: "Open the size menu. J and K move, type a name to jump",
      shortcut: "openTextSize",
      icon: <Type size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("text-size"),
    },
    {
      id: "text-color",
      title: "Text color",
      subtitle: "Open color, highlight, and presets",
      shortcut: "openTextColor",
      icon: <Baseline size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("text-color"),
    },
    {
      id: "reply-mode",
      title: "Reply mode",
      subtitle: "Choose Reply or Reply all",
      shortcut: "openReplyMode",
      icon: <Reply size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("reply-mode"),
    },
    {
      id: "send-later",
      title: "Send later",
      subtitle: "Pick a time for this draft",
      shortcut: "scheduleSend",
      icon: <Clock size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("send-later"),
    },
    ...(active.hubspot ? [
      {
        id: "hubspot-menu",
        title: "HubSpot",
        subtitle: "Open tracking and records when HubSpot is connected",
        shortcut: "openHubSpot" as const,
        icon: <HubSpotIcon size={14} />,
        keepFocus: true,
        group: "compose" as const,
        run: later("hubspot"),
      },
    ] : []),
    {
      id: "bold",
      title: "Bold",
      subtitle: "Bold the selection in the composer",
      shortcut: "formatBold",
      icon: <Bold size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("bold"),
    },
    {
      id: "italic",
      title: "Italic",
      subtitle: "Italicize the selection in the composer",
      shortcut: "formatItalic",
      icon: <Italic size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("italic"),
    },
    {
      id: "underline",
      title: "Underline",
      subtitle: "Underline the selection in the composer",
      shortcut: "formatUnderline",
      icon: <Underline size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("underline"),
    },
    {
      id: "insert-link",
      title: "Insert link",
      subtitle: "Link the selection, or type display text and a URL",
      shortcut: "formatLink",
      icon: <Link2 size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "compose",
      run: later("insert-link"),
    },
    {
      id: "toggle-review",
      title: "Toggle Review Window",
      subtitle: "Turn Review Window on or off for this draft",
      shortcut: "toggleReview",
      icon: <Icon name="mailOpen" size={14} />,
      keepFocus: true,
      group: "compose",
      run: later("toggle-review"),
    },
    {
      id: "send-reviewed",
      title: MODIFIED_SEND_ACTIONS.find((option) => option.id === getAppPrefs().modifiedSend)?.title ?? "Send with review",
      subtitle: MODIFIED_SEND_ACTIONS.find((option) => option.id === getAppPrefs().modifiedSend)?.detail ?? "Send a reviewer preview and schedule the real email.",
      shortcut: "sendWithReview",
      icon: <Icon name="compose" size={14} />,
      keepFocus: true,
      group: "compose",
      run: later("send-reviewed"),
    },
    ...(appleIntelligenceFeatureEnabled(getAppPrefs().appleIntelligence, "draftedReplies")
      ? [
          {
            id: "draft-reply",
            title: "Draft a reply",
            subtitle: "Ask for a reply draft in the open composer",
            icon: <AppleIntelligenceIcon size={14} />,
            keepFocus: true,
            group: "compose" as const,
            run: later("draft-reply"),
          },
        ]
      : []),
  ];
}

function togglePref<K extends keyof ReturnType<typeof getAppPrefs>>(key: K, value: ReturnType<typeof getAppPrefs>[K]) {
  patchAppPrefs({ [key]: value } as Partial<ReturnType<typeof getAppPrefs>>);
}

/** Off clears it; on picks the signature used for the other kind, else the first one. */
function toggleSignatureKind(account: string | null, kind: keyof SigAssignment) {
  setLibrary((lib) => {
    const pick = assignmentFor(lib, account);
    if (pick[kind]) return setAssignment(lib, account, { [kind]: null });
    const other = kind === "newMessages" ? pick.replies : pick.newMessages;
    return setAssignment(lib, account, { [kind]: other ?? lib.signatures[0]?.id ?? null });
  });
}

function settingsPaletteCommands(state: AppState): PaletteCommand[] {
  const prefs = getAppPrefs();
  const theme = getTheme();
  const signatureAccount = state.account?.email ?? null;
  const signaturePick = assignmentFor(getLibrary(), signatureAccount);
  const lights = getShowTrafficLights();
  const themeIcon = theme === "light" ? <Sun size={14} strokeWidth={1.75} /> : theme === "dark" ? <Moon size={14} strokeWidth={1.75} /> : <Monitor size={14} strokeWidth={1.75} />;
  const setMode = (next: Theme) => () => setTheme(next);
  const flip = (title: string, on: boolean): string => (on ? `Turn off ${title}` : `Turn on ${title}`);

  return [
    {
      id: "toggle-notifications",
      title: flip("desktop notifications", prefs.desktopNotificationsEnabled),
      subtitle: "Banners for new mail",
      icon: prefs.desktopNotificationsEnabled ? <BellOff size={14} strokeWidth={1.75} /> : <Bell size={14} strokeWidth={1.75} />,
      group: "settings",
      run: () => {
        const on = !getAppPrefs().desktopNotificationsEnabled;
        togglePref("desktopNotificationsEnabled", on);
        if (on) void requestDesktopNotifications();
      },
    },
    {
      id: "toggle-dock-badge",
      title: flip("the Dock unread count", prefs.dockUnreadBadge),
      subtitle: "Unread count on the Dock icon",
      icon: <Icon name="unread" size={14} />,
      group: "settings",
      run: () => togglePref("dockUnreadBadge", !getAppPrefs().dockUnreadBadge),
    },
    {
      id: "toggle-waiting-list",
      title: flip("the Waiting list", prefs.waitingEnabled),
      subtitle: "Threads where you sent last",
      icon: <Icon name="sent" size={14} />,
      group: "settings",
      run: () => {
        const on = !getAppPrefs().waitingEnabled;
        togglePref("waitingEnabled", on);
        if (!on && state.nav.kind === "waiting") actions().selectNav(defaultInboxNav(getAppPrefs().inboxSortMode));
      },
    },
    ...THREAD_DOUBLE_CLICKS.map((option) => ({
      id: `thread-double-click-${option.id}`,
      title: `Double-click · ${option.title}`,
      subtitle: option.detail,
      icon: <Icon name="mailOpen" size={14} />,
      group: "settings" as const,
      run: () => togglePref("threadDoubleClick", option.id),
    })),
    ...THREAD_MIDDLE_CLICKS.map((option) => ({
      id: `thread-middle-click-${option.id}`,
      title: `Middle-click · ${option.title}`,
      subtitle: option.detail,
      icon: <Icon name="mailOpen" size={14} />,
      group: "settings" as const,
      run: () => togglePref("threadMiddleClick", option.id),
    })),
    ...WAITING_DISMISS_CONTROLS.map((option) => ({
      id: `waiting-done-${option.id}`,
      title: `Mark done with · ${option.title}`,
      subtitle: option.detail,
      icon: <Icon name="noReply" size={14} />,
      group: "settings" as const,
      run: () => togglePref("waitingDismissControl", option.id),
    })),
    ...MODIFIED_SEND_ACTIONS.map((option) => ({
      id: `modified-send-${option.id}`,
      title: `⇧⌘↵ · ${option.title}`,
      subtitle: option.detail,
      icon: <Icon name="compose" size={14} />,
      group: "settings" as const,
      run: () => togglePref("modifiedSend", option.id),
    })),
    {
      id: "toggle-sent-mailbox",
      title: prefs.legacySentMailbox ? "Hide separate Sent folder" : "Show separate Sent folder",
      subtitle: "Separate Sent list in the sidebar",
      icon: <Icon name="sent" size={14} />,
      group: "settings",
      run: () => togglePref("legacySentMailbox", !getAppPrefs().legacySentMailbox),
    },
    {
      id: "toggle-fold-hidden-categories",
      title: prefs.foldHiddenCategories
        ? "Stop folding hidden categories into Inbox"
        : "Fold hidden categories into Inbox",
      subtitle: "Promotions, Updates, Social, and Forums",
      icon: <Icon name="primary" size={14} />,
      group: "settings",
      run: () => togglePref("foldHiddenCategories", !getAppPrefs().foldHiddenCategories),
    },
    {
      id: "inbox-sort-z8l",
      title: "Sort inbox the z8l way",
      subtitle: "One Inbox",
      icon: <Icon name="imbox" size={14} />,
      group: "settings",
      run: () => {
        togglePref("inboxSortMode", "z8l");
        actions().selectNav(defaultInboxNav("z8l"));
      },
    },
    {
      id: "inbox-sort-gmail",
      title: "Sort inbox with Gmail tabs",
      subtitle: "Primary, Social, Promotions, Updates, Forums",
      icon: <Icon name="primary" size={14} />,
      group: "settings",
      run: () => {
        togglePref("inboxSortMode", "gmail");
        actions().selectNav(defaultInboxNav("gmail"));
      },
    },
    ...THREAD_LIST_PRESET_ORDER.filter((id) => id !== "custom").map((id) => ({
      id: `thread-list-${id}`,
      title: `Thread list · ${THREAD_LIST_PRESET_COPY[id].title}`,
      subtitle: THREAD_LIST_PRESET_COPY[id].detail,
      icon: <Icon name="unread" size={14} />,
      group: "settings" as const,
      run: () => setThreadListPreset(id),
    })),
    ...THREAD_LIST_UNREAD.map((option) => ({
      id: `thread-list-unread-${option.id}`,
      title: `Unread threads · ${option.title}`,
      subtitle: option.detail,
      icon: <Bold size={14} strokeWidth={1.75} />,
      group: "settings" as const,
      run: () => patchThreadListPrefs({ unread: option.id }),
    })),
    {
      id: "toggle-unread-background",
      title: flip("the unread background", prefs.threadList.unreadFill),
      subtitle: "Wash behind unread threads",
      icon: <Icon name="unread" size={14} />,
      group: "settings",
      run: () => patchThreadListPrefs({ unreadFill: !getAppPrefs().threadList.unreadFill }),
    },
    {
      id: "toggle-auto-digest",
      title: flip("auto-collapse", prefs.threadAutoDigest),
      subtitle: "Collapse long runs from the same sender",
      icon: <Icon name="chevronDown" size={14} />,
      group: "settings",
      run: () => togglePref("threadAutoDigest", !getAppPrefs().threadAutoDigest),
    },
    ...THREAD_WIDTHS.map((option) => ({
      id: `thread-width-${option.id}`,
      title: `Thread width · ${option.title}`,
      subtitle: option.detail,
      icon: <Baseline size={14} strokeWidth={1.75} />,
      group: "settings" as const,
      run: () => togglePref("threadWidth", option.id),
    })),
    ...PREVIEW_LENGTHS.map((option) => ({
      id: `preview-${option.id}`,
      title: `Message preview · ${option.title}`,
      subtitle: "How far a long message stays open",
      icon: <Icon name="chevronDown" size={14} />,
      group: "settings" as const,
      run: () => togglePref("messagePreviewLength", option.id),
    })),
    {
      id: "theme-light",
      title: "Light appearance",
      subtitle: theme === "light" ? "On now" : "Use the light color mode",
      icon: <Sun size={14} strokeWidth={1.75} />,
      group: "settings",
      run: setMode("light"),
    },
    {
      id: "theme-dark",
      title: "Dark appearance",
      subtitle: theme === "dark" ? "On now" : "Use the dark color mode",
      icon: theme === "dark" ? themeIcon : <Moon size={14} strokeWidth={1.75} />,
      group: "settings",
      run: setMode("dark"),
    },
    {
      id: "theme-system",
      title: "System appearance",
      subtitle: theme === "system" ? "On now" : "Follow this computer",
      icon: <Monitor size={14} strokeWidth={1.75} />,
      group: "settings",
      run: setMode("system"),
    },
    {
      id: "toggle-traffic-lights",
      title: flip("window traffic lights", lights),
      subtitle: "Close, minimize, and zoom in the sidebar",
      icon: <Icon name="close" size={14} />,
      group: "settings",
      run: () => setShowTrafficLights(!getShowTrafficLights()),
    },
    ...(getLibrary().signatures.length
      ? [
          {
            id: "toggle-signature-new",
            title: flip("the signature on new messages", Boolean(signaturePick.newMessages)),
            subtitle: "New messages from this account",
            icon: <Pencil size={14} strokeWidth={1.75} />,
            group: "settings" as const,
            run: () => toggleSignatureKind(signatureAccount, "newMessages"),
          },
          {
            id: "toggle-signature-replies",
            title: flip("the signature on replies", Boolean(signaturePick.replies)),
            subtitle: "Replies and forwards from this account",
            icon: <Pencil size={14} strokeWidth={1.75} />,
            group: "settings" as const,
            run: () => toggleSignatureKind(signatureAccount, "replies"),
          },
        ]
      : []),
  ];
}

function paletteCommands(
  state: AppState,
  showKeyboardHelp: () => void,
  onOpenGo: () => void,
  multiIds: string[],
  active: ActivePlugins,
): PaletteCommand[] {
  const prefs = getAppPrefs();
  const target = paletteTarget(state, multiIds);
  const selected = target?.anchor ?? null;
  const singleTarget = target?.ids.length === 1;
  const selectedWaiting = selected ? conversationWaitingStatus(selected, state) : null;

  const settingsSections: { id: SettingsSection; title: string }[] = [
    { id: "general", title: "General" },
    { id: "compose", title: "Compose" },
    { id: "ai", title: "AI" },
    { id: "theme", title: "Appearance" },
    { id: "threadlist", title: "Thread list" },
    { id: "reading", title: "Reading" },
    { id: "sidebar", title: "Sidebar" },
    { id: "shortcuts", title: "Keyboard shortcuts" },
    { id: "filters", title: "Filters & forwarding" },
    { id: "review", title: "Review Window" },
    { id: "integrations", title: "Plugins" },
    { id: "devices", title: "Devices" },
    { id: "labs", title: "Labs" },
    { id: "stats", title: "Stats for nerds" },
    { id: "accounts", title: "Account" },
  ];

  return [
    ...threadPaletteCommands(state, multiIds, active),
    {
      id: "compose",
      title: "New message",
      subtitle: "Start a new email in To",
      shortcut: "newMessage",
      icon: <Icon name="compose" size={14} />,
      home: true,
      keepFocus: true,
      group: "compose",
      run: () => actions().beginCompose(),
    },
    ...composerPaletteCommands(state, active),
    {
      id: "nav-unread",
      title: "Go to Unread",
      subtitle: "Show unread mail",
      shortcut: "navUnread",
      icon: <Icon name="unread" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate",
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
            home: true,
            keepFocus: true,
            group: "navigate" as const,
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
            home: singleTarget,
            group: singleTarget ? ("context" as const) : ("thread" as const),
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
            group: "thread" as const,
            run: () => {
              const id = state.selectedID;
              window.setTimeout(() => requestOpenConversationActions(id), 0);
            },
          },
          {
            id: "open-thread",
            title: "Open thread",
            subtitle: "Focus the newest message in this thread",
            shortcut: "openThread" as const,
            icon: <Icon name="mailOpen" size={14} />,
            keepFocus: true,
            group: "thread" as const,
            run: () => focusReadingAfterThreadChange(),
          },
          {
            id: "back-to-list",
            title: "Back to list",
            subtitle: "Focus this thread in the list",
            shortcut: "backToThreadList" as const,
            icon: <Icon name="chevronLeft" size={14} />,
            keepFocus: true,
            group: "thread" as const,
            run: () => focusSelectedListRow(),
          },
          {
            id: "next-message",
            title: "Next message",
            subtitle: "Focus the next message in this thread",
            shortcut: "nextMessage" as const,
            icon: <Icon name="chevronDown" size={14} />,
            group: "thread" as const,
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
            group: "thread" as const,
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
            group: "thread" as const,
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
            group: "thread" as const,
            run: () => {
              window.setTimeout(() => focusLatestMessage(), 0);
            },
          },
          {
            id: "toggle-message",
            title: "Expand or collapse",
            subtitle: "Expand or collapse the focused message",
            shortcut: "toggleMessage" as const,
            icon: <Icon name="chevronRight" size={14} />,
            group: "thread" as const,
            run: () => {
              window.setTimeout(() => toggleFocusedMessage(), 0);
            },
          },
          {
            id: "toggle-all-messages",
            title: "Expand or collapse all",
            subtitle: "Expand every message and collapsed group, or collapse them",
            shortcut: "toggleAllMessages" as const,
            icon: <Icon name="chevronDown" size={14} />,
            group: "thread" as const,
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
            group: "thread" as const,
            run: () => {
              window.setTimeout(() => openFocusedAttachment(), 0);
            },
          },
        ]
      : []),
    {
      id: "search-mail",
      title: "Search mail",
      subtitle: "Focus search",
      shortcut: "searchMail",
      icon: <Icon name="search" size={14} />,
      group: "view",
      run: () => {},
    },
    {
      id: "refresh",
      title: "Refresh",
      subtitle: "Resync this account",
      shortcut: "refresh",
      icon: <RefreshCw size={14} strokeWidth={1.75} />,
      home: true,
      group: "view",
      run: () => void actions().resync(),
    },
    {
      id: "go-menu",
      title: "Go to",
      subtitle: "Then I for Inbox, S for Sent, or comma for Settings",
      shortcut: "openGo",
      icon: <Icon name="chevronRight" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate",
      run: () => onOpenGo(),
    },
    ...TABS.map((tab) => ({
      id: `nav-tab-${tab.id}`,
      title: `Go to ${shortcutNavLabel(TAB_SHORTCUT[tab.id], "gmail") ?? tab.label}`,
      subtitle: tab.id === "primary" ? "Inbox" : tab.label,
      shortcut: TAB_SHORTCUT[tab.id],
      icon: <Icon name={tab.id} size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate" as const,
      run: () => arriveAtNav({ kind: "tab", tab: tab.id }),
    })),
    {
      id: "nav-all",
      title: "Go to All Mail",
      subtitle: "Every message except Archive, Spam, and Trash",
      icon: <Icon name="allMail" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate" as const,
      run: () => arriveAtNav({ kind: "all" }),
    },
    ...(prefs.legacySentMailbox
      ? [
          {
            id: "nav-sent",
            title: "Go to Sent",
            subtitle: "Mail you sent",
            shortcut: "goSent" as const,
            icon: <Icon name="sent" size={14} />,
            home: true,
            keepFocus: true,
            group: "navigate" as const,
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
      home: true,
      keepFocus: true,
      group: "navigate" as const,
      run: () => arriveAtNav({ kind: "mailbox", mailbox: folder.id }),
    })),
    {
      id: "nav-snoozed",
      title: "Go to Snoozed",
      subtitle: "Threads coming back later",
      shortcut: "goSnoozed" as const,
      icon: <Icon name="snooze" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate",
      run: () => arriveAtNav({ kind: "snoozed" }),
    },
    {
      id: "nav-scheduled",
      title: "Go to Scheduled",
      subtitle: "Messages waiting to send",
      shortcut: "goScheduled" as const,
      icon: <Icon name="schedule" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate",
      run: () => arriveAtNav({ kind: "scheduled" }),
    },
    ...sidebarUserLabels(state.gmailLabels).map((label) => ({
      id: `label-${label.id}`,
      title: label.name,
      subtitle: "Go to label",
      icon: <Icon name="tag" size={14} />,
      keepFocus: true,
      group: "labels" as const,
      run: () => arriveAtNav({ kind: "label", id: label.id }),
    })),
    {
      id: "settings",
      title: "Go to Settings",
      subtitle: "Open settings",
      shortcut: "openSettings",
      icon: <Settings size={14} strokeWidth={1.75} />,
      home: true,
      keepFocus: true,
      group: "settings",
      run: () => actions().openSettings(),
    },
    ...settingsSections.map((section) => ({
      id: `settings-${section.id}`,
      title: section.title,
      subtitle: "Preferences",
      icon: <Settings size={14} strokeWidth={1.75} />,
      group: "settings" as const,
      run: () => actions().openSettings(section.id),
    })),
    ...SETTINGS_FINDS.map((find) => ({
      id: `settings-find-${settingsFindId(find.label)}`,
      title: find.label,
      subtitle: `Settings · ${settingsSectionLabel(find.section)}`,
      keywords: find.keywords,
      icon: <Settings size={14} strokeWidth={1.75} />,
      keepFocus: true,
      group: "settings" as const,
      run: () => actions().openSettings(settingsFindId(find.label)),
    })),
    {
      id: "settings-next-section",
      title: "Next settings section",
      subtitle: "Move down the settings section list",
      shortcut: "settingsNextSection" as const,
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      group: "settings" as const,
      run: () => {
        const ids = settingsSections.map((section) => section.id);
        const current = state.settingsOpen ? state.settingsSection : "general";
        const index = Math.max(0, ids.indexOf(current));
        const next = ids[(index + 1) % ids.length];
        if (state.settingsOpen) actions().selectSettingsSection(next);
        else actions().openSettings(next);
        requestSettingsNav("nav");
      },
    },
    {
      id: "settings-previous-section",
      title: "Previous settings section",
      subtitle: "Move up the settings section list",
      shortcut: "settingsPreviousSection" as const,
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      group: "settings" as const,
      run: () => {
        const ids = settingsSections.map((section) => section.id);
        const current = state.settingsOpen ? state.settingsSection : "general";
        const index = Math.max(0, ids.indexOf(current));
        const previous = ids[(index - 1 + ids.length) % ids.length];
        if (state.settingsOpen) actions().selectSettingsSection(previous);
        else actions().openSettings(previous);
        requestSettingsNav("nav");
      },
    },
    {
      id: "settings-open-section",
      title: "Open settings section",
      subtitle: "Move into the first control of the open section",
      shortcut: "settingsOpenSection" as const,
      icon: <Icon name="chevronRight" size={14} />,
      keepFocus: true,
      group: "settings" as const,
      run: () => {
        if (!state.settingsOpen) actions().openSettings();
        requestSettingsNav("enter");
      },
    },
    {
      id: "settings-back-to-sections",
      title: "Settings section list",
      subtitle: "Focus the settings section list",
      shortcut: "settingsBackToSections" as const,
      icon: <Icon name="chevronLeft" size={14} />,
      keepFocus: true,
      group: "settings" as const,
      run: () => {
        if (!state.settingsOpen) actions().openSettings();
        requestSettingsNav("nav");
      },
    },
    {
      id: "focus-previous-surface",
      title: "Previous surface",
      subtitle: "Focus mailbox, list, thread, or inspector",
      shortcut: "focusPreviousSurface",
      icon: <Icon name="chevronLeft" size={14} />,
      home: true,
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
      home: true,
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
      home: true,
      group: "inspector",
      run: () => toggleInspector(),
    },
    {
      id: "toggle-list",
      title: prefs.conversationListOpen ? "Hide conversation list" : "Show conversation list",
      subtitle: "Toggle the thread list",
      shortcut: "toggleConversationList",
      icon: <Icon name="unread" size={14} />,
      home: true,
      group: "view",
      run: () => toggleConversationList(),
    },
    {
      id: "toggle-sidebar",
      title: prefs.sidebarOpen ? "Hide sidebar" : "Show sidebar",
      subtitle: "Toggle the mailbox sidebar",
      shortcut: "toggleSidebar",
      icon: <Icon name="sidebar" size={14} />,
      home: true,
      group: "view",
      run: () => toggleSidebar(),
    },
    {
      id: "toggle-vertical",
      title: currentVerticalOn() ? "Use horizontal layout" : "Use vertical layout",
      subtitle: "Stack the list above the thread, and keep that choice",
      shortcut: "toggleVerticalLayout",
      icon: <Icon name="sidebar" size={14} />,
      home: true,
      group: "view",
      run: () => toggleVerticalFromShortcut(),
    },
    {
      id: "focus-sidebar",
      title: "Focus sidebar",
      subtitle: "Move into the mailbox sidebar. Press again for the thread list",
      shortcut: "focusSidebar",
      icon: <Icon name="sidebar" size={14} />,
      home: true,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => {
          if (surfaceOf(document.activeElement) === "sidebar") focusMailSurface("list");
          else focusMailSurface("sidebar");
        }, 0);
      },
    },
    {
      id: "focus-inspector",
      title: "Focus inspector",
      subtitle: "Move into people, labels, and files. Press again for the thread list",
      shortcut: "focusInspector",
      icon: <Icon name="inspector" size={14} />,
      home: true,
      keepFocus: true,
      group: "inspector",
      run: () => {
        window.setTimeout(() => {
          if (surfaceOf(document.activeElement) === "inspector") focusMailSurface("list");
          else requestInspectorFocus();
        }, 0);
      },
    },
    {
      id: "inspector-next",
      title: "Next inspector row",
      subtitle: "Move down the inspector",
      shortcut: "inspectorNext",
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      group: "inspector",
      run: () => {
        window.setTimeout(() => dispatchInspectorCommand("ArrowDown"), 0);
      },
    },
    {
      id: "inspector-previous",
      title: "Previous inspector row",
      subtitle: "Move up the inspector",
      shortcut: "inspectorPrevious",
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      group: "inspector",
      run: () => {
        window.setTimeout(() => dispatchInspectorCommand("ArrowUp"), 0);
      },
    },
    {
      id: "inspector-open",
      title: "Open inspector row",
      subtitle: "Run the focused person, label, or file",
      shortcut: "inspectorOpen",
      icon: <Icon name="chevronRight" size={14} />,
      keepFocus: true,
      group: "inspector",
      run: () => {
        window.setTimeout(() => dispatchInspectorCommand("Enter"), 0);
      },
    },
    {
      id: "sidebar-next",
      title: "Next mailbox",
      subtitle: "Move down the sidebar. Type a name to jump",
      shortcut: "sidebarNext",
      icon: <Icon name="chevronDown" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("z8l-sidebar-command", { detail: "ArrowDown" })), 0);
      },
    },
    {
      id: "sidebar-previous",
      title: "Previous mailbox",
      subtitle: "Move up the sidebar",
      shortcut: "sidebarPrevious",
      icon: <Icon name="chevronUp" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("z8l-sidebar-command", { detail: "ArrowUp" })), 0);
      },
    },
    {
      id: "sidebar-open",
      title: "Open mailbox",
      subtitle: "Open it and move into the thread list",
      shortcut: "sidebarOpen",
      icon: <Icon name="chevronRight" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("z8l-sidebar-command", { detail: "Enter" })), 0);
      },
    },
    {
      id: "sidebar-collapse",
      title: "Collapse section",
      subtitle: "Collapse the focused sidebar section",
      shortcut: "sidebarCollapse",
      icon: <Icon name="chevronLeft" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("z8l-sidebar-command", { detail: "ArrowLeft" })), 0);
      },
    },
    {
      id: "sidebar-expand",
      title: "Expand section",
      subtitle: "Expand the focused sidebar section",
      shortcut: "sidebarExpand",
      icon: <Icon name="chevronRight" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("z8l-sidebar-command", { detail: "ArrowRight" })), 0);
      },
    },
    {
      id: "sidebar-menu",
      title: "Sidebar menu",
      subtitle: "Actions for the focused mailbox",
      shortcut: "openSidebarMenu",
      icon: <Icon name="more" size={14} />,
      keepFocus: true,
      group: "navigate",
      run: () => {
        window.setTimeout(() => {
          focusMailSurface("sidebar");
          window.dispatchEvent(new CustomEvent("z8l-open-sidebar-menu"));
        }, 0);
      },
    },
    {
      id: "context-menu",
      title: "Open context menu",
      subtitle: "Menu for the focused thread, message, or mailbox",
      shortcut: "openContextMenu",
      icon: <Icon name="more" size={14} />,
      home: true,
      keepFocus: true,
      group: "thread",
      run: () => {
        window.setTimeout(() => {
          const active = document.activeElement;
          if (active instanceof Element && active.closest(".sidebar-nav-shell")) {
            window.dispatchEvent(new CustomEvent("z8l-open-sidebar-menu"));
            return;
          }
          if (!requestOpenMessageMenu()) requestOpenConversationActions(state.selectedID);
        }, 0);
      },
    },
    {
      id: "keyboard-help",
      title: "Keyboard shortcuts",
      subtitle: "Cheat sheet",
      shortcut: "keyboardHelp",
      icon: <Keyboard size={14} strokeWidth={1.75} />,
      home: true,
      group: "settings",
      run: () => showKeyboardHelp(),
    },
    ...settingsPaletteCommands(state),
  ];
}

function paletteMailItem(state: AppState, conversation: Conversation, self: Set<string>): PaletteMail {
  const title = conversationTitle(conversation, state.people, self);
  const names = conversation.participantEmails
    .filter((email) => !self.has(email))
    .map((email) => state.people[email]?.name ?? email)
    .join(", ");
  return {
    id: conversation.id,
    title,
    subtitle: [names || "Just you", mailboxLabel(conversation)].join(" · "),
    when: relativeListTime(conversation.lastMessageAt),
    conversation,
  };
}

/**
 * Local-index hits as palette rows. Equal title matches share a score.
 * The palette sort then prefers the newer thread. A weaker match stays ahead of that tie.
 */
function localMailRows(state: AppState, local: LocalMail, query: string): { score: number; titleIndexes: number[]; item: PaletteMail }[] {
  const self = selfEmailSet(state.account, state.google?.email);
  const words = tokenizeMailQuery(query.replace(/"/g, " "))
    .filter((token) => token.kind === "text" && !token.value.startsWith("-"))
    .map((token) => token.value)
    .join(" ");
  const rows = local.conversations.slice(0, MAIL_LIMIT).map(({ conversation }) => {
    const item = paletteMailItem(state, conversation, self);
    const hit = words ? scoreFields([{ text: item.title, weight: 1, highlight: true }], words) : null;
    return { item, titleScore: hit?.score ?? 0, titleIndexes: hit?.indexes ?? [] };
  });
  const hasTitleMatch = rows.some((row) => row.titleScore > 0);
  return rows.map((row, index) => ({
    score: mailRowScore(row.titleScore, index, hasTitleMatch),
    titleIndexes: row.titleIndexes,
    item: row.item,
  }));
}

function searchMail(
  state: AppState,
  query: string,
): { score: number; titleIndexes: number[]; item: PaletteMail }[] {
  const self = selfEmailSet(state.account, state.google?.email);
  const selfEmails = [...self];
  return state.conversations
    .map((conversation) => {
      const messages = state.messages[conversation.id] ?? [];
      const hit = mailMatches(
        conversation,
        messages,
        {
          people: state.people,
          labels: state.gmailLabels,
          selfEmails,
          snoozed: isSnoozed(conversation.id),
        },
        query,
      );
      if (!hit) return null;
      const title = conversationTitle(conversation, state.people, self);
      const names = conversation.participantEmails
        .filter((email) => !self.has(email))
        .map((email) => state.people[email]?.name ?? email)
        .join(", ");
      return {
        score: hit.score,
        titleIndexes: hit.titleIndexes,
        item: {
          id: conversation.id,
          title,
          subtitle: [names || "Just you", mailboxLabel(conversation)].join(" · "),
          when: relativeListTime(conversation.lastMessageAt),
          conversation,
        } satisfies PaletteMail,
      };
    })
    .filter((entry): entry is { score: number; titleIndexes: number[]; item: PaletteMail } => entry !== null)
    .sort(
      (a, b) =>
        b.score - a.score ||
        new Date(b.item.conversation.lastMessageAt).getTime() - new Date(a.item.conversation.lastMessageAt).getTime(),
    );
}

function mailboxLabel(conversation: Conversation): string {
  if (conversation.mailbox === "inbox") {
    const tab = conversation.inboxTab ?? "primary";
    return tab === "primary" ? "Inbox" : tab[0].toUpperCase() + tab.slice(1);
  }
  return conversation.mailbox[0].toUpperCase() + conversation.mailbox.slice(1);
}

