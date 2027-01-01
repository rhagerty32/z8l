import { flushComposers } from "./composerFlush";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import {
  applyDockBadge,
  setSidebarOpen,
  toggleConversationList,
  toggleInspector,
  toggleSidebar,
  getAppPrefs,
  useAppPrefs,
} from "./appPrefs";
import { requestInspectorFocus } from "./inspectorFocus";
import {
  CommandPalette,
  rememberCommandPaletteOpener,
  restoreCommandPaletteFocus,
} from "./components/CommandPalette";
import {
  KeyboardHelp,
  rememberKeyboardHelpOpener,
  restoreKeyboardHelpFocus,
} from "./components/KeyboardHelp";
import { composeNestedOverlayOpen } from "./components/ComposeNew";
import { requestComposerCommand } from "./composerCommands";
import { allowReplyFieldFocus } from "./replyFocus";
import { GoHint } from "./components/GoHint";
import { BootScreen } from "./components/BootScreen";
import { SignedOutScreen } from "./components/SignedOutScreen";
import { isSignedOut } from "./signedOut";
import { pinTargetConversationId, requestOpenConversationActions, requestOpenLabel, requestOpenMove, requestOpenRemind, requestThreadCommand } from "./conversationActions";
import {
  alignLabel,
  alignMute,
  alignPin,
  bulkArchive,
  bulkForward,
  bulkMarkRead,
  bulkMarkUnread,
  bulkSpam,
  bulkTrash,
  bulkWaiting,
  clearRowSelection,
  currentActionIds,
  knownConversationIds,
  extendFocusedSelection,
  selectAllVisibleRows,
  toggleFocusedRow,
} from "./threadBulk";
import { getThreadMultiSelect, listPaneHasFocus } from "./threadMultiSelect";
import {
  focusLatestMessage,
  focusMessageByDelta,
  forwardFocusedMessage,
  messageNavBlocked,
  openFocusedAttachment,
  readingPaneOwnsKey,
  replyToFocusedMessage,
  toggleAllMessages,
  toggleFocusedMessage,
} from "./messageFocus";
import { focusAdjacentSurface, focusMailSurface, focusReadingAfterThreadChange, focusSelectedListRow, rememberSurfaceFocus, surfaceOf } from "./surfaceFocus";
import { acceptNavRepeat } from "./holdRepeat";
import { ActionToasts, focusLatestActionToast } from "./components/ActionToasts";
import { OsFileDragOverlay } from "./components/OsFileDragOverlay";
import { DriveFolderHost } from "./components/DriveFolderModal";
import { PluginModalsHost } from "./components/PluginModals";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TelemetryConsentModal } from "./components/TelemetryConsentModal";
import { shouldShowTelemetryConsent } from "./telemetryConsent";
import { closeRenameDialog, getRenameDialog } from "./renameDialog";
import { ThreadActionPicker } from "./components/ThreadActionPicker";
import { ConversationList } from "./components/ConversationList";
import { GoHighLevelPage, HubSpotEmailsPage, SettingsModal, SpacesView } from "./components/lazyViews";
import { rememberSettingsReturn } from "./settingsKeyboard";
import { restoreContextMenuFocus } from "./components/ContextMenu";
import { rememberFindOpener, restoreFindFocus } from "./components/ThreadFindBar";
import { ShellChrome } from "./components/ShellChrome";
import { Sidebar } from "./components/Sidebar";
import { ThreadInspector } from "./components/ThreadInspector";
import { ThreadWorkspace } from "./components/ThreadWorkspace";
import { SidebarInset, SidebarProvider } from "./components/ui/sidebar";
import { eventMatchesBinding, eventMatchesShortcut, eventMatchesThreadDeleteKey, eventMatchesVimTrash, isCloseWindowEvent, isComposerEditorTarget, isShortcutOverlayOpen, matchesAnyShortcut, getBinding, isRecordingShortcut, isTypingTarget, MENU_ACTION_FLAG } from "./shortcuts";
import { navForInboxShortcut, toggleFilterNav } from "./inboxSort";
import { arriveAtNav } from "./mailboxLanding";
import { copyForShortcut } from "./copyLinks";
import { popOutThread, popThreadQuery } from "./popThread";
import { toggleVerticalFromShortcut, useLayoutMode, useVerticalLayout } from "./verticalSession";
import { VERTICAL_LAYOUT } from "./verticalLayout";
import { VerticalSplit } from "./components/VerticalSplit";
import { desktopAPI } from "./desktopApi";
import { noticeBadgeCount, parkedInboxTabs } from "./hiddenNotice";
import { syncMailBanners } from "./mailNotificationCenter";
import { markReadSweep } from "./markReadQuery";
import { remoteNavCount } from "./sidebarCounts";
import { installEditorKeyHandler } from "./editorKeys";
import { actions, getState, isMailboxListOnly, isShellReady, subscribe, unreadConversationIds, unreadCount, useAppPick } from "./store";
import { beginHistoryGesture, installThreadTrail } from "./viewHistory";
import { installViewHistory, travelView } from "./viewHistorySync";
import { getSpacesState, spacesActions } from "./spaces/spacesStore";
import {
  findPreview,
  findPreviewQuery,
  goPreview,
  keysPreview,
  keysPreviewFocusId,
  labelPreview,
  palettePreview,
  reviewPreview,
  settingsPreview,
  smartCardsPreview,
} from "./uiPreview";
import { SmartCardsGallery } from "./smartCards/SmartCardsGallery";
import { ReviewBanner, ReviewConfirmScreen } from "./components/ReviewSurfaces";
import { refreshSlackStatus } from "./slackStore";
import {
  closeWorkspaceFind,
  getWorkspaceFind,
  openWorkspaceFind,
  useWorkspaceFind,
} from "./workspaceFind";

/** Mouse buttons, ⌘[ / ⌘], and the macOS back gesture Logi Options+ sends. */
function runHistory(direction: "back" | "forward"): void {
  if (composeNestedOverlayOpen()) return;
  if (
    document.querySelector(
      "[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker], .command-palette, .keyboard-help, .go-hint, .person-popover, .attach-preview-overlay, .slack-send-root, .grok-bot-root, .muse-bot-root, .ticktick-root",
    )
  ) {
    return;
  }
  if (!beginHistoryGesture(direction)) return;
  if (travelView(direction)) return;
  if (direction === "forward") return;
  const state = getState();
  if (state.settingsOpen) return;
  if (state.spacesOpen) {
    if (getSpacesState().loopReturn) spacesActions.backToLoops();
    return;
  }
  if (state.composing || !state.selectedID) return;
  if (getAppPrefs().layoutMode === "single") {
    actions().backToMailboxList();
    return;
  }
  actions().closeReading();
}

function singlePaneBackTarget(target: EventTarget | null): boolean {
  if (popThreadQuery()) return false;
  if (getAppPrefs().layoutMode !== "single" || isMailboxListOnly()) return false;
  const current = getState();
  if (current.composing || current.spacesOpen || current.settingsOpen || !current.selectedID) return false;
  if (isTypingTarget(target)) return false;
  if (!(target instanceof Element)) return true;
  return !target.closest(
    ".sidebar, [data-z8l-menu], [data-z8l-snooze], [data-z8l-picker], .composer-wrap, .compose-new, .person-popover, .attach-preview-overlay",
  );
}

function returnReadingFocusToList(event: KeyboardEvent): boolean {
  if (messageNavBlocked()) return false;
  if (!readingPaneOwnsKey(event.target) && !singlePaneBackTarget(event.target)) return false;
  event.preventDefault();
  if (event.target instanceof HTMLElement) rememberSurfaceFocus(event.target);
  if (getAppPrefs().layoutMode === "single") {
    actions().backToMailboxList();
    window.requestAnimationFrame(() => focusSelectedListRow());
    return true;
  }
  focusSelectedListRow();
  return true;
}

/** ↑↓ move the message ring while the reading pane is focused. The bubble handles its own arrows. */
function readingPaneArrow(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat) return false;
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
  if (messageNavBlocked() || !readingPaneOwnsKey(event.target)) return false;
  if (event.target instanceof Element && event.target.matches(".bubble[data-message-focus]")) return false;
  return focusMessageByDelta(event.key === "ArrowDown" ? 1 : -1);
}

const APP_KEYS = ["account", "uiPreview", "settingsOpen", "spacesOpen", "hubspotOpen", "gohighlevelOpen", "contactPageEmail", "conversations", "composing", "selectedID", "electron", "google", "accountUnread", "labelCounts", "search"] as const;

export function App() {
  const state = useAppPick(APP_KEYS);
  const shellReady = useSyncExternalStore(subscribe, isShellReady, () => false);
  const prefs = useAppPrefs();
  const paletteSeed = palettePreview();
  const findSeed = useRef(findPreview()).current;
  const findSeeded = useRef(false);
  const settingsSeed = useRef(settingsPreview()).current;
  const reviewSeed = useRef(reviewPreview()).current;
  const smartCardsSeed = useRef(smartCardsPreview()).current;
  const settingsSeeded = useRef(false);
  const labelSeed = useRef(labelPreview()).current;
  const labelSeeded = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(paletteSeed.mode !== "off");
  const paletteReturn = useRef<HTMLElement | null>(null);
  const paletteWasOpen = useRef(false);
  const suppressPaletteRestore = useRef(false);
  const keysSeed = useRef(keysPreview()).current;
  const [keysOpen, setKeysOpen] = useState(keysSeed.mode === "home" || keysSeed.mode === "focus");
  const goSeed = useRef(goPreview()).current;
  const [goOpen, setGoOpen] = useState(goSeed);
  const [goHold, setGoHold] = useState(goSeed);
  const keysReturn = useRef<HTMLElement | null>(null);
  const keysWasOpen = useRef(false);
  const suppressKeysRestore = useRef(false);
  const find = useWorkspaceFind();
  const popped = popThreadQuery();

  useEffect(() => installViewHistory(), []);

  useEffect(() => installThreadTrail(runHistory), []);

  useEffect(() => desktopAPI()?.onHistoryGesture?.(runHistory), []);
  useEffect(() => installEditorKeyHandler(), []);

  useEffect(() => {
    if (!popped) return;
    const conversation = state.conversations.find((item) => item.id === popped);
    const title = conversation?.localTitle?.trim() || conversation?.subject?.trim();
    document.title = title ? `${title} — z8l` : "z8l";
  }, [popped, state.conversations]);

  // Stable, so the memoized list does not re-render whenever App does.
  const openPalette = useCallback(() => {
    paletteReturn.current = rememberCommandPaletteOpener();
    setPaletteOpen(true);
  }, []);

  useLayoutEffect(() => {
    if (paletteOpen) {
      if (!paletteReturn.current) paletteReturn.current = rememberCommandPaletteOpener();
      paletteWasOpen.current = true;
      return;
    }
    if (!paletteWasOpen.current) return;
    paletteWasOpen.current = false;
    const opener = paletteReturn.current;
    paletteReturn.current = null;
    if (suppressPaletteRestore.current) {
      suppressPaletteRestore.current = false;
      return;
    }
    restoreCommandPaletteFocus(opener);
  }, [paletteOpen]);

  useLayoutEffect(() => {
    if (keysSeed.mode !== "return") return;
    const opener = document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
    if (opener) restoreKeyboardHelpFocus(opener);
  }, [keysSeed]);

  useLayoutEffect(() => {
    if (keysOpen) {
      if (!keysReturn.current) keysReturn.current = rememberKeyboardHelpOpener();
      keysWasOpen.current = true;
      return;
    }
    if (!keysWasOpen.current) return;
    keysWasOpen.current = false;
    const opener = keysReturn.current;
    keysReturn.current = null;
    if (suppressKeysRestore.current) {
      suppressKeysRestore.current = false;
      return;
    }
    restoreKeyboardHelpFocus(opener);
  }, [keysOpen]);

  const showKeyboardHelp = () => {
    if (paletteOpen) suppressPaletteRestore.current = true;
    keysReturn.current = (paletteOpen ? paletteReturn.current : null) ?? rememberKeyboardHelpOpener();
    setPaletteOpen(false);
    setKeysOpen(true);
  };

  useLayoutEffect(() => {
    if (findSeeded.current || findSeed.mode === "off") return;
    findSeeded.current = true;
    if (findSeed.mode === "return") {
      const row = document.querySelector<HTMLElement>(
        ".list-pane .conv-row.is-selected, .list-pane .pin-cell.is-selected",
      );
      if (row) restoreContextMenuFocus(row);
      return;
    }
    rememberFindOpener();
    openWorkspaceFind(findPreviewQuery(findSeed));
  }, [findSeed]);

  useLayoutEffect(() => {
    if (labelSeed.mode !== "off") return;
    if (settingsSeed.mode === "off") return;
    if (settingsSeed.mode === "return") {
      const opener = document.querySelector<HTMLElement>("[data-sidebar-account]");
      if (opener) restoreContextMenuFocus(opener);
      return;
    }
    if (settingsSeeded.current) return;
    settingsSeeded.current = true;
    actions().openSettings(settingsSeed.section);
  }, [settingsSeed, labelSeed]);

  const reviewSeeded = useRef(false);
  useLayoutEffect(() => {
    if (reviewSeed === "off" || reviewSeed === "confirm" || reviewSeeded.current) return;
    reviewSeeded.current = true;
    actions().installReviewPreview(reviewSeed);
  }, [reviewSeed]);

  useEffect(() => {
    actions().absorbReviewedMailbox();
    let messages = getState().messages;
    let conversations = getState().conversations;
    const stop = subscribe(() => {
      const next = getState();
      if (next.messages === messages && next.conversations === conversations) return;
      messages = next.messages;
      conversations = next.conversations;
      actions().absorbReviewedMailbox();
    });
    return () => {
      stop();
    };
  }, []);

  useLayoutEffect(() => {
    if (labelSeed.mode === "off" || labelSeeded.current) return;
    labelSeeded.current = true;
    actions().openSettings("sidebar");
  }, [labelSeed]);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  useEffect(() => {
    const onOnline = () => {
      void desktopAPI()?.networkOnline?.();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  useEffect(() => {
    return desktopAPI()?.onCloseThread?.(() => {
      const current = getState();
      const known = new Set(current.conversations.map((item) => item.id));
      const threadOpen =
        current.composing ||
        (getAppPrefs().layoutMode === "single"
          ? !isMailboxListOnly() && Boolean(current.selectedID && known.has(current.selectedID))
          : Boolean(current.selectedID && known.has(current.selectedID))) ||
        Boolean(current.threadLayout?.ids.some((id) => known.has(id)));
      if (threadOpen) {
        if (getAppPrefs().layoutMode === "single" && !current.composing) actions().backToMailboxList();
        else actions().closeReading();
        return;
      }
      void desktopAPI()?.windowClose?.();
    });
  }, []);

  useEffect(() => {
    const park = () => {
      // Land coalesced composer keystrokes before the draft is parked.
      flushComposers();
      if (getState().composing) actions().minimizeCompose();
    };
    window.addEventListener("pagehide", park);
    return () => window.removeEventListener("pagehide", park);
  }, []);

  const hiddenSweepKey = useRef(new Map<string, string>());
  useEffect(() => {
    const current = getState();
    const parked = parkedInboxTabs(prefs);
    const count = unreadCount(current, { kind: "unread" });
    let hiddenRemote = 0;
    for (const tab of parked) {
      hiddenRemote += remoteNavCount(current.labelCounts, { kind: "tab", tab }) ?? 0;
    }
    applyDockBadge(count);
    syncMailBanners({
      badgeCount: noticeBadgeCount(count, hiddenRemote),
      accountEmail: current.account?.email ?? null,
      hiddenTabs: parked,
      conversations: current.conversations.map((conversation) => ({
        id: conversation.id,
        gmailThreadID: conversation.gmailThreadID,
        unread: conversation.unread,
        mailbox: conversation.mailbox,
        inboxTab: conversation.inboxTab,
      })),
    });
    const email = current.account?.email ?? "";
    const still = new Set<string>();
    for (const tab of parked) {
      const remote = remoteNavCount(current.labelCounts, { kind: "tab", tab }) ?? 0;
      const local = unreadConversationIds({ kind: "tab", tab }, current).length;
      const key = `${email}:${tab}`;
      still.add(key);
      if (remote <= 0 && local <= 0) continue;
      const stamp = `${remote}:${local}`;
      if (hiddenSweepKey.current.get(key) === stamp) continue;
      hiddenSweepKey.current.set(key, stamp);
      const sweep = markReadSweep({ kind: "tab", tab }, null);
      if (sweep) void desktopAPI()?.markQueryRead?.(sweep.query, sweep.labelIds);
    }
    for (const key of hiddenSweepKey.current.keys()) {
      if (!still.has(key)) hiddenSweepKey.current.delete(key);
    }
  }, [state.conversations, state.accountUnread, state.labelCounts, state.account, prefs.dockUnreadBadge, prefs.sidebarItems, prefs.foldHiddenCategories]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      if (isCloseWindowEvent(e)) {
        e.preventDefault();
        if (popThreadQuery()) {
          void desktopAPI()?.windowClose?.();
          return;
        }
        const current = getState();
        const known = new Set(current.conversations.map((item) => item.id));
        const threadOpen =
          current.composing ||
          (getAppPrefs().layoutMode === "single"
            ? !isMailboxListOnly() && Boolean(current.selectedID && known.has(current.selectedID))
            : Boolean(current.selectedID && known.has(current.selectedID))) ||
          Boolean(current.threadLayout?.ids.some((id) => known.has(id)));
        if (threadOpen) {
          if (getAppPrefs().layoutMode === "single" && !current.composing) actions().backToMailboxList();
          else actions().closeReading();
          return;
        }
        void desktopAPI()?.windowClose?.();
        return;
      }
      if (eventMatchesShortcut(e, "refresh")) {
        if (e.repeat) return;
        e.preventDefault();
        void actions().checkMail("all");
        return;
      }
      // Read the store at event time so this handler does not need to re-bind when the list cursor moves.
      const state = getState();

      const target = e.target as HTMLElement | null;
      const typing = isTypingTarget(target);
      const vimTrash = eventMatchesVimTrash(e);

      if (eventMatchesShortcut(e, "undo")) {
        // The reply box takes ⌘Z only when it still has text to restore. Otherwise this undoes archive or delete.
        if (typing && !isComposerEditorTarget(target)) return;
        e.preventDefault();
        actions().undoMailbox();
        return;
      }
      if (eventMatchesShortcut(e, "redo")) {
        if (typing && !isComposerEditorTarget(target)) return;
        e.preventDefault();
        actions().redoMailbox();
        return;
      }

      if (eventMatchesShortcut(e, "keyboardHelp")) {
        const binding = getBinding("keyboardHelp");
        if (typing && !binding.meta) return;
        e.preventDefault();
        if (keysOpen) {
          setKeysOpen(false);
          return;
        }
        if (paletteOpen) suppressPaletteRestore.current = true;
        keysReturn.current = (paletteOpen ? paletteReturn.current : null) ?? rememberKeyboardHelpOpener();
        if (paletteOpen) setPaletteOpen(false);
        setKeysOpen(true);
        return;
      }

      if (keysOpen) {
        if (matchesAnyShortcut(e, "cancel", "menuClose")) {
          e.preventDefault();
          setKeysOpen(false);
        }
        return;
      }

      if (eventMatchesShortcut(e, "searchMail")) {
        if (typing || e.repeat || goOpen || state.settingsOpen) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]")) return;
        e.preventDefault();
        if (!paletteOpen) paletteReturn.current = rememberCommandPaletteOpener();
        setPaletteOpen(true);
        return;
      }

      if (eventMatchesShortcut(e, "focusSearch")) {
        e.preventDefault();
        setPaletteOpen((open) => {
          if (!open) paletteReturn.current = rememberCommandPaletteOpener();
          return !open;
        });
        return;
      }

      if (paletteOpen) {
        if (eventMatchesShortcut(e, "cancel")) {
          e.preventDefault();
          setPaletteOpen(false);
        }
        return;
      }

      if (eventMatchesShortcut(e, "findInThread")) {
        if (state.settingsOpen) return;
        e.preventDefault();
        rememberFindOpener();
        openWorkspaceFind();
        return;
      }
      if (
        eventMatchesShortcut(e, "openGrok") ||
        eventMatchesShortcut(e, "openMuse") ||
        eventMatchesShortcut(e, "openSlack") ||
        eventMatchesShortcut(e, "openLinear")
      ) {
        if (state.settingsOpen || e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]")) return;
        e.preventDefault();
        const command = eventMatchesShortcut(e, "openGrok")
          ? "grok"
          : eventMatchesShortcut(e, "openMuse")
            ? "muse"
            : eventMatchesShortcut(e, "openSlack")
              ? "slack"
              : "linear";
        requestThreadCommand(command);
        return;
      }

      if (eventMatchesShortcut(e, "openSettings")) {
        e.preventDefault();
        if (state.settingsOpen) return;
        rememberSettingsReturn(document.activeElement);
        actions().openSettings();
        return;
      }

      if (eventMatchesShortcut(e, "cancel")) {
        if (getRenameDialog() && !isTypingTarget(e.target)) {
          e.preventDefault();
          closeRenameDialog();
          return;
        }
        if (getWorkspaceFind().open) {
          e.preventDefault();
          closeWorkspaceFind();
          restoreFindFocus();
          return;
        }
        if (state.settingsOpen) {
          e.preventDefault();
          actions().closeSettings();
          return;
        }
        if (document.querySelector(".composer-confirm")) {
          e.preventDefault();
          requestComposerCommand("keep-draft");
          return;
        }
        if (composeNestedOverlayOpen()) return;
        if (target?.closest(".composer-wrap, .compose-new")) {
          e.preventDefault();
          target.blur();
          return;
        }
        if (state.contactPageEmail) {
          e.preventDefault();
          if (typing && target?.closest(".contact-page")) target.blur();
          else actions().closeContactPage();
          return;
        }
        if (
          state.search.trim() &&
          !typing &&
          !isShortcutOverlayOpen() &&
          !document.querySelector(".person-popover, .attach-preview-overlay")
        ) {
          e.preventDefault();
          actions().setSearch("");
          document.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']")?.focus();
          return;
        }
        if (returnReadingFocusToList(e)) return;
        if (eventMatchesShortcut(e, "clearRowSelection") && getThreadMultiSelect().ids.length > 0) {
          e.preventDefault();
          clearRowSelection(state.selectedID);
          return;
        }
        if (typing) target?.blur();
        return;
      }

      if (!typing && eventMatchesShortcut(e, "backToThreadList")) {
        if (returnReadingFocusToList(e)) return;
      }

      if (
        !typing &&
        eventMatchesShortcut(e, "clearRowSelection") &&
        getThreadMultiSelect().ids.length > 0 &&
        !document.querySelector("[data-z8l-menu], [data-z8l-snooze]")
      ) {
        e.preventDefault();
        clearRowSelection(state.selectedID);
        return;
      }

      if (eventMatchesShortcut(e, "attachFile")) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".composer-attach-input")?.click();
        return;
      }

      if (
        !state.settingsOpen &&
        target?.closest(".composer-wrap, .compose-new") &&
        !document.querySelector(".command-palette, .keyboard-help")
      ) {
        if (eventMatchesShortcut(e, "revealCc")) {
          e.preventDefault();
          requestComposerCommand("reveal-cc");
          return;
        }
        if (eventMatchesShortcut(e, "revealBcc")) {
          e.preventDefault();
          requestComposerCommand("reveal-bcc");
          return;
        }
        if (eventMatchesShortcut(e, "discardDraft")) {
          e.preventDefault();
          requestComposerCommand("discard");
          return;
        }
        if (eventMatchesShortcut(e, "openTextSize")) {
          e.preventDefault();
          requestComposerCommand("text-size");
          return;
        }
        if (eventMatchesShortcut(e, "openTextColor")) {
          e.preventDefault();
          requestComposerCommand("text-color");
          return;
        }
        if (eventMatchesShortcut(e, "openReplyMode")) {
          e.preventDefault();
          requestComposerCommand("reply-mode");
          return;
        }
        if (eventMatchesShortcut(e, "openHubSpot")) {
          e.preventDefault();
          requestComposerCommand("hubspot");
          return;
        }
        if (eventMatchesShortcut(e, "formatLink")) {
          e.preventDefault();
          requestComposerCommand("insert-link");
          return;
        }
      }

      // A list in the composer stops ⌘[ and ⌘] first, so indent and outdent still win there.
      if (eventMatchesShortcut(e, "historyBack")) {
        if (e.repeat) return;
        e.preventDefault();
        runHistory("back");
        return;
      }
      if (eventMatchesShortcut(e, "historyForward")) {
        if (e.repeat) return;
        e.preventDefault();
        runHistory("forward");
        return;
      }

      // A choice made from the Mail menu is explicit: it must work even when a field (search) still has focus.
      const fromMenu = (e as unknown as Record<string, unknown>)[MENU_ACTION_FLAG] !== undefined;
      if (typing && !fromMenu) return;

      if (eventMatchesShortcut(e, "newMessage")) {
        e.preventDefault();
        actions().beginCompose();
        return;
      }

      if (state.settingsOpen) return;

      if (eventMatchesShortcut(e, "focusSidebar")) {
        if (e.repeat || document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        if (surfaceOf(document.activeElement) === "sidebar") focusMailSurface("list");
        else focusMailSurface("sidebar");
        return;
      }
      if (eventMatchesShortcut(e, "focusInspector")) {
        if (e.repeat || document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        if (surfaceOf(document.activeElement) === "inspector") focusMailSurface("list");
        else requestInspectorFocus();
        return;
      }

      if (
        eventMatchesShortcut(e, "openGo") &&
        !e.repeat &&
        !messageNavBlocked() &&
        !composeNestedOverlayOpen() &&
        !Object.values(state.labelHotkeys).some((binding) => eventMatchesBinding(e, binding))
      ) {
        e.preventDefault();
        setGoHold(false);
        setGoOpen(true);
        return;
      }

      if (eventMatchesShortcut(e, "toggleInspector")) {
        if (popped || typing) return;
        e.preventDefault();
        toggleInspector();
        return;
      }
      if (eventMatchesShortcut(e, "toggleSidebar")) {
        if (popped || typing) return;
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (eventMatchesShortcut(e, "toggleConversationList")) {
        if (popped) return;
        e.preventDefault();
        toggleConversationList();
        return;
      }
      if (eventMatchesShortcut(e, "toggleVerticalLayout")) {
        if (popped || (typing && !fromMenu)) return;
        e.preventDefault();
        toggleVerticalFromShortcut();
        return;
      }
      if (eventMatchesShortcut(e, "popThread")) {
        if (e.repeat || document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        if (!id) return;
        e.preventDefault();
        popOutThread(id);
        return;
      }
      if (eventMatchesShortcut(e, "goSent") && prefs.legacySentMailbox) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "sent" });
        return;
      }
      if (eventMatchesShortcut(e, "navUnread")) {
        e.preventDefault();
        actions().selectNav(toggleFilterNav(state.nav, { kind: "unread" }, prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navWaiting")) {
        if (!prefs.waitingEnabled) return;
        e.preventDefault();
        actions().selectNav(toggleFilterNav(state.nav, { kind: "waiting" }, prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navPrimary")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("primary", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navSocial")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("social", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navPromotions")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("promotions", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navUpdates")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("updates", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navForums")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("forums", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navDrafts")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "drafts" });
        return;
      }
      if (eventMatchesShortcut(e, "navSpam")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "spam" });
        return;
      }
      if (eventMatchesShortcut(e, "navArchive")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "archive" });
        return;
      }
      if (eventMatchesShortcut(e, "navTrash")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "trash" });
        return;
      }
      if (eventMatchesShortcut(e, "goSnoozed")) {
        e.preventDefault();
        arriveAtNav({ kind: "snoozed" });
        return;
      }
      if (eventMatchesShortcut(e, "goScheduled")) {
        e.preventDefault();
        arriveAtNav({ kind: "scheduled" });
        return;
      }

      for (const [labelID, binding] of Object.entries(state.labelHotkeys)) {
        if (eventMatchesBinding(e, binding)) {
          const ids = currentActionIds(state.selectedID);
          const anchor = ids[0];
          if (!anchor) return;
          e.preventDefault();
          const adding = !(state.conversations.find((conversation) => conversation.id === anchor)?.userLabelIDs ?? []).includes(labelID);
          alignLabel(ids, labelID, adding);
          return;
        }
      }

      if (!typing && eventMatchesShortcut(e, "focusToast")) {
        if (goOpen || keysOpen || paletteOpen || state.settingsOpen) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        focusLatestActionToast();
        return;
      }

      if (eventMatchesShortcut(e, "focusNextSurface")) {
        if (e.repeat || messageNavBlocked() || composeNestedOverlayOpen()) return;
        if (focusAdjacentSurface(1)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "focusPreviousSurface")) {
        if (e.repeat || messageNavBlocked() || composeNestedOverlayOpen()) return;
        if (focusAdjacentSurface(-1)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "toggleRowSelect")) {
        if (e.repeat || !listPaneHasFocus()) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        toggleFocusedRow(state.selectedID);
      } else if (matchesAnyShortcut(e, "extendSelectionDown", "extendSelectionDownAlt")) {
        if (!listPaneHasFocus()) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        extendFocusedSelection(1, state.selectedID);
      } else if (matchesAnyShortcut(e, "extendSelectionUp", "extendSelectionUpAlt")) {
        if (!listPaneHasFocus()) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        e.preventDefault();
        extendFocusedSelection(-1, state.selectedID);
      } else if (eventMatchesShortcut(e, "selectAllVisible")) {
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker], .command-palette, .keyboard-help, .attach-preview-overlay")) return;
        if (target?.closest(".composer-wrap, .compose-new, .composer-link-popover")) return;
        e.preventDefault();
        selectAllVisibleRows(state.selectedID);
      } else if (eventMatchesShortcut(e, "nextConversation")) {
        // Holding the key keeps moving, throttled so it does not outrun the list.
        e.preventDefault();
        if (!acceptNavRepeat(1, e.repeat)) return;
        const reading = readingPaneOwnsKey(e.target);
        actions().selectRelative(1);
        if (reading) focusReadingAfterThreadChange();
      } else if (eventMatchesShortcut(e, "previousConversation")) {
        e.preventDefault();
        if (!acceptNavRepeat(-1, e.repeat)) return;
        const reading = readingPaneOwnsKey(e.target);
        actions().selectRelative(-1);
        if (reading) focusReadingAfterThreadChange();
      } else if (eventMatchesShortcut(e, "nextMessage")) {
        if (!messageNavBlocked() && focusMessageByDelta(1)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "previousMessage")) {
        if (!messageNavBlocked() && focusMessageByDelta(-1)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "latestMessage")) {
        if (!messageNavBlocked() && focusLatestMessage()) e.preventDefault();
      } else if (readingPaneArrow(e)) {
        e.preventDefault();
      } else if (eventMatchesShortcut(e, "toggleMessage")) {
        if (!messageNavBlocked() && toggleFocusedMessage()) e.preventDefault();
      } else if (eventMatchesShortcut(e, "toggleAllMessages")) {
        if (!messageNavBlocked() && toggleAllMessages()) e.preventDefault();
      } else if (eventMatchesShortcut(e, "openAttachment")) {
        if (!messageNavBlocked() && openFocusedAttachment()) e.preventDefault();
      } else if (eventMatchesShortcut(e, "forwardMessage")) {
        if (messageNavBlocked()) return;
        const checked = getThreadMultiSelect().ids;
        if (checked.length > 0) {
          e.preventDefault();
          void bulkForward(checked);
        } else if (forwardFocusedMessage()) {
          e.preventDefault();
        }
      } else if (eventMatchesShortcut(e, "archive")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        bulkArchive(ids);
      } else if (eventMatchesShortcut(e, "togglePin")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        alignPin(ids, id);
      } else if (eventMatchesShortcut(e, "toggleTodo")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        for (const threadId of ids) void actions().toggleTodo(threadId);
      } else if (eventMatchesShortcut(e, "copyThreadLink")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        // Show Cc owns this chord inside the composer.
        if (target?.closest(".composer-wrap, .compose-new")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const conversation = state.conversations.find((item) => item.id === id);
        if (!conversation) return;
        e.preventDefault();
        const self = new Set(state.account ? [state.account.email.toLowerCase()] : []);
        void copyForShortcut(
          getAppPrefs().copyShortcutTarget,
          conversation,
          state.messages[conversation.id] ?? [],
          self,
        );
      } else if (eventMatchesShortcut(e, "toggleMute")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        alignMute(ids, id);
      } else if (eventMatchesShortcut(e, "trash") || vimTrash || eventMatchesThreadDeleteKey(e)) {
        if (e.repeat) return;
        if (typing) return;
        if (state.settingsOpen || goOpen) return;
        if (isShortcutOverlayOpen()) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        bulkTrash(ids);
      } else if (eventMatchesShortcut(e, "markRead")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        bulkMarkRead(ids);
      } else if (
        eventMatchesShortcut(e, "openConversationMenu") ||
        eventMatchesShortcut(e, "openContextMenu") ||
        e.key === "ContextMenu"
      ) {
        if (e.repeat) return;
        if (surfaceOf(document.activeElement) === "sidebar") return;
        if (requestOpenConversationActions(state.selectedID)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "dismissWaiting")) {
        const ids = knownConversationIds(currentActionIds(state.selectedID), state.conversations);
        if (prefs.waitingEnabled && ids.length > 0) {
          e.preventDefault();
          bulkWaiting(ids, state.nav.kind === "waiting");
        }
      } else if (eventMatchesShortcut(e, "remindLater")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const mailbox = state.conversations.find((conversation) => conversation.id === id)?.mailbox;
        if (mailbox && mailbox !== "trash" && mailbox !== "spam" && requestOpenRemind(id)) {
          e.preventDefault();
        }
      } else if (eventMatchesShortcut(e, "openLabel")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]")) return;
        if (requestOpenLabel(state.selectedID)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "moveToFolder")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker]")) return;
        if (requestOpenMove(state.selectedID)) e.preventDefault();
      } else if (eventMatchesShortcut(e, "spam")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        bulkSpam(ids);
      } else if (eventMatchesShortcut(e, "markUnread")) {
        if (e.repeat) return;
        if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;
        const active = document.activeElement;
        const id = pinTargetConversationId(state.selectedID, active instanceof Element ? active : null);
        const ids = knownConversationIds(currentActionIds(id), state.conversations);
        if (ids.length === 0) return;
        e.preventDefault();
        bulkMarkUnread(ids);
      } else if (eventMatchesShortcut(e, "replyAll")) {
        if (messageNavBlocked()) return;
        e.preventDefault();
        requestComposerCommand("open");
        if (!replyToFocusedMessage("replyAll") && state.selectedID) {
          actions().applyReplyMode(state.selectedID, "replyAll");
        }
        allowReplyFieldFocus();
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(".composer-editor")?.focus();
          });
        });
      } else if (eventMatchesShortcut(e, "focusReply")) {
        if (e.repeat || messageNavBlocked() || !state.selectedID) return;
        e.preventDefault();
        requestComposerCommand("open");
        if (!replyToFocusedMessage("reply") && state.selectedID) {
          actions().applyReplyMode(state.selectedID, "reply");
        }
        allowReplyFieldFocus();
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(".composer-editor")?.focus();
          });
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    prefs.legacySentMailbox,
    prefs.inboxSortMode,
    prefs.waitingEnabled,
    paletteOpen,
    keysOpen,
    goOpen,
    find.hits.length,
  ]);

  // Nothing to inspect while composing, or when no thread is selected. The reading pane owns that empty state.
  const threadOpen = state.conversations.some((item) => item.id === state.selectedID);
  const inspectorOpen = prefs.inspectorOpen && !state.composing && !state.contactPageEmail && threadOpen;
  const listOpen = prefs.conversationListOpen;
  const layoutMode = useLayoutMode();
  const singlePane = layoutMode === "single" && !popped;
  const mailboxListOnly = useSyncExternalStore(subscribe, isMailboxListOnly, () => false);
  const showSinglePaneList = singlePane && mailboxListOnly && !state.composing;
  const showSinglePaneThread = singlePane && (!mailboxListOnly || state.composing);
  const vertical = useVerticalLayout() && !popped && !singlePane;
  const [layoutSwitching, setLayoutSwitching] = useState(false);
  const verticalSeen = useRef(vertical);
  useEffect(() => {
    if (verticalSeen.current === vertical) return;
    verticalSeen.current = vertical;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setLayoutSwitching(true);
    const timer = window.setTimeout(() => setLayoutSwitching(false), VERTICAL_LAYOUT.crossfadeMs);
    return () => window.clearTimeout(timer);
  }, [vertical]);
  const mailMainClass = [
    "mail-main",
    inspectorOpen ? "is-inspector-open" : "",
    listOpen ? "" : "is-list-closed",
    singlePane && showSinglePaneList ? "is-single-list" : "",
    singlePane && showSinglePaneThread ? "is-single-thread" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (!shellReady) return <BootScreen />;

  if (state.uiPreview && smartCardsSeed?.mode === "gallery") {
    return <SmartCardsGallery />;
  }

  if (state.uiPreview && reviewSeed === "confirm") {
    return <ReviewConfirmScreen />;
  }

  // Signed out (desktop app, nobody signed in with Google): the signed-out screen instead of the mail shell.
  if (isSignedOut(state)) {
    return (
      <>
        <SignedOutScreen />
        <ErrorBoundary label="Settings"><SettingsModal /></ErrorBoundary>
        <ActionToasts />
        <DriveFolderHost />
        <ErrorBoundary label="A plugin"><PluginModalsHost /></ErrorBoundary>
      </>
    );
  }

  if (popped) {
    return (
      <>
        <div className="shell is-pop">
          <ShellChrome bare />
          <div className="mail-main is-list-closed is-pop">
            <ErrorBoundary label="The thread view"><ThreadWorkspace /></ErrorBoundary>
          </div>
        </div>
        <ErrorBoundary label="Settings"><SettingsModal /></ErrorBoundary>
        {paletteOpen ? (
          <CommandPalette
            initialQuery={paletteSeed.query}
            initialActive={paletteSeed.active}
            onClose={(options) => {
              if (options?.restore === false) {
                suppressPaletteRestore.current = true;
                rememberSettingsReturn(paletteReturn.current);
              }
              setPaletteOpen(false);
            }}
            onShowKeyboardHelp={showKeyboardHelp}
            onOpenGo={() => {
              suppressPaletteRestore.current = true;
              setGoOpen(true);
            }}
          />
        ) : null}
        {goOpen ? <GoHint hold={goHold} onClose={() => setGoOpen(false)} /> : null}
        {keysOpen ? (
          <KeyboardHelp
            initialId={keysPreviewFocusId(keysSeed)}
            initialQuery={keysSeed.query}
            seedFocus={keysSeed.mode === "focus"}
            onClose={(options) => {
              if (options?.restore === false) {
                suppressKeysRestore.current = true;
                rememberSettingsReturn(keysReturn.current);
              }
              setKeysOpen(false);
            }}
          />
        ) : null}
        <ThreadActionPicker />
        <OsFileDragOverlay />
        <ActionToasts />
        <DriveFolderHost />
        <ErrorBoundary label="A plugin"><PluginModalsHost /></ErrorBoundary>
      </>
    );
  }

  return (
    <>
      {state.uiPreview ? (
        <div className="ui-preview-banner" role="status">
          UI preview — no Google sign-in or Gmail traffic.
        </div>
      ) : null}
      <div
        className={[
          "shell",
          vertical ? "is-vertical" : "",
          singlePane ? "is-single-pane" : "",
          vertical && inspectorOpen ? "is-inspector-open" : "",
          layoutSwitching ? "is-layout-switching" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <ShellChrome />
        <SidebarProvider
          open={prefs.sidebarOpen}
          onOpenChange={setSidebarOpen}
          style={{ "--sidebar-width": `${prefs.sidebarWidth}px` } as CSSProperties}
        >
          <Sidebar />
          <SidebarInset className={state.spacesOpen || state.hubspotOpen || state.gohighlevelOpen ? "mail-main is-spaces" : mailMainClass}>
            {state.hubspotOpen ? (
              <HubSpotEmailsPage />
            ) : state.gohighlevelOpen ? (
              <GoHighLevelPage />
            ) : state.spacesOpen ? (
              <SpacesView />
            ) : vertical ? (
              <div className="vertical-top-main">
                {state.account || state.uiPreview ? <ReviewBanner accountId={state.account?.email ?? "local"} /> : null}
                {listOpen ? <ConversationList onSearch={openPalette} /> : null}
              </div>
            ) : showSinglePaneList ? (
              <>
                {state.account || state.uiPreview ? <ReviewBanner accountId={state.account?.email ?? "local"} /> : null}
                {listOpen ? <ConversationList onSearch={openPalette} /> : null}
              </>
            ) : showSinglePaneThread ? null : (
              <>
                {state.account || state.uiPreview ? <ReviewBanner accountId={state.account?.email ?? "local"} /> : null}
                {listOpen ? <ConversationList onSearch={openPalette} /> : null}
              </>
            )}
            {vertical && !state.spacesOpen && !state.hubspotOpen && !state.gohighlevelOpen ? <VerticalSplit /> : null}
            {state.spacesOpen || state.hubspotOpen || state.gohighlevelOpen || showSinglePaneList ? null : <ErrorBoundary label="The thread view"><ThreadWorkspace /></ErrorBoundary>}
            {state.spacesOpen || state.hubspotOpen || state.gohighlevelOpen ? null : <ThreadInspector open={inspectorOpen && !showSinglePaneList} />}
          </SidebarInset>
        </SidebarProvider>
      </div>
      <ErrorBoundary label="Settings"><SettingsModal /></ErrorBoundary>
      {!state.settingsOpen &&
      !state.composing &&
      !paletteOpen &&
      shouldShowTelemetryConsent({
        signedIn: Boolean(state.account) && !state.uiPreview,
        consentVersion: prefs.telemetryConsentVersion,
      }) ? (
        <TelemetryConsentModal />
      ) : null}
      {paletteOpen ? (
        <CommandPalette
          initialQuery={paletteSeed.query}
          initialActive={paletteSeed.active}
          onClose={(options) => {
            if (options?.restore === false) {
              suppressPaletteRestore.current = true;
              rememberSettingsReturn(paletteReturn.current);
            }
            setPaletteOpen(false);
          }}
          onShowKeyboardHelp={showKeyboardHelp}
          onOpenGo={() => {
            suppressPaletteRestore.current = true;
            setGoOpen(true);
          }}
        />
      ) : null}
      {goOpen ? <GoHint hold={goHold} onClose={() => setGoOpen(false)} /> : null}
      {keysOpen ? (
        <KeyboardHelp
          initialId={keysPreviewFocusId(keysSeed)}
          initialQuery={keysSeed.query}
          seedFocus={keysSeed.mode === "focus"}
          onClose={(options) => {
            if (options?.restore === false) {
              suppressKeysRestore.current = true;
              rememberSettingsReturn(keysReturn.current);
            }
            setKeysOpen(false);
          }}
        />
      ) : null}
      <ThreadActionPicker />
      <OsFileDragOverlay />
      <ActionToasts />
      <DriveFolderHost />
      <ErrorBoundary label="A plugin"><PluginModalsHost /></ErrorBoundary>
    </>
  );
}
