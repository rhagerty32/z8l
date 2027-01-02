import { inviteRowTitle } from "../invites/inviteFormat";
import { authErrorCopy } from "../syncError";
import { esignDocumentTitle, presentEsignList } from "../esign/parse";
import { EsignListStatus } from "../esign/SignatureCard";
import { otpCodeForThread } from "../../electron/otpNotice";
import { OtpCopy } from "./OtpCopy";
import { visibleAttachments } from "../invites/inviteAttachments";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { CornerDownRight } from "lucide-react";
import { useAttachmentDrop } from "../attachmentDrop";
import { osFileDragState, subscribeOsFileDrag } from "../localFileDrop";
import { getAppPrefs, isThreadMuted, useAppPrefs, type ThreadDoubleClick, type ThreadMiddleClick } from "../appPrefs";
import {
  accountPerson,
  conversationTitle,
  listSenderName,
  messageTime,
  personForEmail,
  relativeListTime,
  rowPeopleFor,
  snippet,
  presentReactionPreview,
  withAccountPhoto,
  type RowPeople,
} from "../format";
import { bubbleName, initialsFrom, selfEmailSet } from "../person";
import { visibleThreadMessages } from "../reactionRules";
import { conversationSentLast } from "../sentLast";
import { Icon, SplitSlotIcon } from "../icons";
import { eventMatchesShortcut, getBinding, useShortcutBindings } from "../shortcuts";
import { acceptNavRepeat } from "../holdRepeat";
import { defaultInboxNav, mailboxListTitle, resolveNav } from "../inboxSort";
import { desktopAPI } from "../desktopApi";
import { backfillWire } from "../backfillPlan";
import { backTopWanted } from "../listBackTop";
import { LIST_MOTION_TIMING, planListMotion, shouldAnimateListMotion } from "../listMotion";
import { foldedInboxTabs } from "../hiddenNotice";
import { listPrefixKey, loadOlderRequest, OLDER_MISS_CAP, OLDER_NEAR_PX, olderFollowUp } from "../olderMail";
import { remoteNavCount } from "../sidebarCounts";
import { showsMail } from "../signedOut";
import { actions, getState, leaveThreadHover, listedConversations, listedForwardIndex, useAppPick, useAppSelector, useDeferredAppPick, useListInputsVersion, userLabelsOn, warmThreadNow, warmThreadOnHover, warmVisibleThreads, type AppState } from "../store";
import { useReplyDraftHasText } from "../replyDrafts";
import { listRowNeedsDraftIcon } from "../threadListDraft";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";
import { labelSwatch } from "../labelStorage";
import type { Conversation, GmailLabel, InboxSortMode, Message, Person } from "../types";
import { PinnedAvatarCluster } from "./Avatar";
import { contextMenuSeed, contextPreview, listStatePreview, pickerPreview, renamePreview, type ListStatePreview } from "../uiPreview";
import { registerListConversationMenu, requestOpenLabel, requestOpenMove, requestOpenRemind } from "../conversationActions";
import {
  applyRowClick,
  bulkArchive,
  bulkForward,
  bulkMarkRead,
  bulkMarkUnread,
  bulkSpam,
  bulkTrash,
  clearRowSelection,
  emptyListedFolder,
  selectAllVisibleRows,
} from "../threadBulk";
import { pruneToVisible, registerListViewport, useThreadMultiSelect } from "../threadMultiSelect";
import { VERTICAL_LAYOUT } from "../verticalLayout";
import {
  LIST_OVERSCAN_ROWS,
  indexById,
  renderedIndexes,
  revealScrollTop,
  rowWindow,
  rowsHeight,
  type RowWindow,
} from "../listLayout";
import { visibleViewportIDs } from "../prefetch";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { RowQuickActions, runRowQuick } from "./RowQuickActions";
import { holdQuickRow } from "../rowQuickInput";
import { Avatar } from "./Avatar";
import { ThreadRowBody } from "./ThreadRowBody";
import type { ThreadListSettings } from "../threadListSettings";
import { hoverClusterReplacesTime, itemVisible, layoutRowGeometry, type ThreadRowLayout } from "../threadRowLayout";
import type { RowQuickSide } from "../rowQuickActions";
import { RawMessageSheet, type RawSection } from "./Thread";
import { ContextMenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { ConversationLabelMarks } from "./LabelTag";
import { getRenameDialog, openRenameDialog, subscribeRenameDialog } from "../renameDialog";
import { ThreadRenameField } from "./ThreadRenameField";
import { searchHighlightTerms, searchListLine } from "../searchHighlight";
import { HighlightedText } from "./HighlightedText";
import { popOutThread } from "../popThread";
import { openThreadPicker, type ThreadPickerKind } from "../threadPicker";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import type { EmptyArtName } from "./empty-art/emptyArtLoaders";
import { EmptyState, ListSkeleton, SurfaceHint, type EmptyTone } from "./EmptyState";
import { ReviewBadge } from "./ReviewSurfaces";
import { listFocusAction } from "../listFocus";
import { focusReadingAfterThreadChange, rememberSurfaceFocus } from "../surfaceFocus";
import { beginSplitDrag, consumeSplitDragClick, setSplitListTarget, useSplitDrag } from "../threadSplitDrag";
import { requestForwardClose, requestForwardOpen } from "../forwardOpenRequest";
import { getForwardListFocus, getForwardOpenParent, subscribeForwardListFocus } from "../forwardListFocus";
import { isMultiLayout, splitSlotFor } from "../threadLayout";

type Menu = {
  id: string;
  x: number;
  y: number;
  returnTo: HTMLElement | null;
  seeded?: boolean;
  submenu?: string | null;
};

function rowIsActive(id: string, selectedID: string | null, forwardRowID: string | null): boolean {
  if (forwardRowID) return id === forwardRowID;
  return id === selectedID;
}

function rowById(list: ParentNode, id: string | null): HTMLElement | null {
  if (!id) return null;
  return list.querySelector<HTMLElement>(
    `.conv-row[data-conversation-id="${CSS.escape(id)}"], .pin-cell[data-conversation-id="${CSS.escape(id)}"]`,
  );
}

function placeListFocus(el: HTMLElement) {
  if (document.activeElement !== el) {
    el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  }
  rememberSurfaceFocus(el);
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Anchor the actions menu at the overflow control, or the row’s right edge. */
export function rowMenuPoint(row: HTMLElement): { x: number; y: number } {
  const more = row.querySelector<HTMLElement>("[data-row-action='more']");
  const moreRect = more?.getBoundingClientRect();
  if (moreRect && moreRect.width > 0 && moreRect.height > 0) {
    return { x: Math.round(moreRect.right - 2), y: Math.round(moreRect.top + 4) };
  }
  const rect = row.getBoundingClientRect();
  return { x: Math.round(rect.right - 8), y: Math.round(rect.top + 10) };
}

function isConversationMenuKey(event: ReactKeyboardEvent): boolean {
  if (event.repeat || event.nativeEvent.isComposing || event.key === "Process") return false;
  if (event.key === "ContextMenu") return true;
  return eventMatchesShortcut(event, "openConversationMenu") || eventMatchesShortcut(event, "openContextMenu");
}

function shownControl(el: HTMLElement | null): HTMLElement | undefined {
  if (!el || el.offsetParent === null) return undefined;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return undefined;
  return el;
}

function handleRowChromeKeys(
  event: ReactKeyboardEvent<HTMLElement>,
  opts: {
    onOpen: () => void;
    onOpenMenu: (x: number, y: number, returnTo: HTMLElement) => void;
  },
) {
  if (event.nativeEvent.isComposing || event.key === "Process") return;
  const row = event.currentTarget;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target?.closest("input, textarea, .name-rename")) return;

  if (isConversationMenuKey(event)) {
    event.preventDefault();
    event.stopPropagation();
    const opener = contextMenuReturnTarget(row) ?? row;
    const point = rowMenuPoint(row);
    opts.onOpenMenu(point.x, point.y, opener);
    return;
  }

  if (target?.closest(".pin-more, .conv-more")) {
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      row.focus({ preventScroll: true });
    }
    return;
  }

  if (eventMatchesShortcut(event, "openThread") && !event.repeat) {
    event.preventDefault();
    event.stopPropagation();
    opts.onOpen();
    return;
  }

  if (event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey)) {
    const more =
      shownControl(row.querySelector(".conv-more")) ?? shownControl(row.querySelector(".pin-more"));
    if (!more) return;
    event.preventDefault();
    more.focus({ preventScroll: true });
    return;
  }

  if (
    (event.key === "ArrowDown" || event.key === "ArrowUp") &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.ctrlKey
  ) {
    event.preventDefault();
    // Holding ↑/↓ keeps moving at the same throttled rate as holding J/K.
    const direction = event.key === "ArrowDown" ? 1 : -1;
    if (acceptNavRepeat(direction, event.repeat)) actions().selectRelative(direction);
  }
}

const EMPTY_TIMES: number[] = [];

const LIST_KEYS = [
  "conversations",
  "messages",
  "people",
  "gmailLabels",
  "account",
  "google",
  "nav",
  "search",
  "remoteSearch",
  "selectedID",
  "threadLayout",
  "uiPreview",
  "syncLabel",
  "syncFraction",
  "firstSync",
  "authError",
  "accountUnread",
  "labelCounts",
  "listPrefixes",
] as const;

export const ConversationList = memo(function ConversationList({ onSearch }: { onSearch: () => void }) {
  const state = useDeferredAppPick(LIST_KEYS);
  const forwardRowID = useSyncExternalStore(subscribeForwardListFocus, getForwardListFocus, () => null);
  useListInputsVersion();
  const prefs = useAppPrefs();
  const listState = useRef(listStatePreview()).current;
  // Each mailbox already has a saved row list. This is a lookup unless the mail changed.
  const listed = listState === "off" ? listedConversations(state) : NO_CONVERSATIONS
  const multi = useThreadMultiSelect();
  const checkedIds = useMemo(() => new Set(multi.ids), [multi.ids]);
  const rows = useMemo(
    () => rowsWithForwardChildren(listed, state.conversations),
    [listed, state.conversations],
  );
  const pinned = rows.pinned;
  const rest = rows.rest;
  const olderKey = useMemo(() => {
    const query = state.search.trim();
    const remote =
      state.remoteSearch && state.remoteSearch.query === query
        ? { query: state.remoteSearch.query, exhausted: state.remoteSearch.exhausted }
        : null;
    const request = loadOlderRequest(
      state.nav,
      query,
      remote,
      foldedInboxTabs(prefs),
      resolveTodoLabelId(state.gmailLabels),
    );
    return request ? JSON.stringify(request) : "";
  }, [state.nav, state.search, state.remoteSearch, state.gmailLabels, prefs.sidebarItems, prefs.foldHiddenCategories]);
  const restIndex = useMemo(() => indexById(rest.map((c) => c.id)), [rest]);
  const rowPeople = useMemo<RowPeople>(
    () => ({ account: state.account, google: state.google, people: state.people }),
    [state.account, state.google, state.people],
  );
  const slots = useMemo(() => {
    const map = new Map<string, RowSlot>();
    if (!isMultiLayout(state.threadLayout) || !state.threadLayout) return map;
    for (const id of state.threadLayout.ids) {
      const slot = splitSlotFor(state.threadLayout, id);
      if (slot) map.set(id, slot);
    }
    return map;
  }, [state.threadLayout]);
  const title = mailboxListTitle(state.nav, state.gmailLabels, prefs.inboxSortMode);
  const folderNav = resolveNav(state.nav, prefs.inboxSortMode);
  const emptyFolderLabel =
    listed.length > 0 && folderNav.kind === "mailbox" && folderNav.mailbox === "spam"
      ? "Empty Spam"
      : listed.length > 0 && folderNav.kind === "mailbox" && folderNav.mailbox === "trash"
        ? "Empty Trash"
        : null;
  const searchQuery = state.search.trim();
  const searchTerms = useMemo(() => searchHighlightTerms(searchQuery), [searchQuery]);
  const vacant = emptyView(state, prefs.inboxSortMode, listState);
  // First pull of a new account: the header carries the sync label and a progress line, and skeleton rows wait
  // under any rows that have arrived. If it failed with nothing loaded, the thread pane holds the error card.
  const firstSyncing = Boolean(state.google && !state.uiPreview && state.firstSync && state.syncLabel && !state.authError);
  const firstSyncFailed = Boolean(state.google && !state.uiPreview && state.authError && state.conversations.length === 0);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [threadRaw, setThreadRaw] = useState<{
    conversationID: string;
    section: RawSection;
    returnTo: HTMLElement | null;
  } | null>(null);
  const previewSeed = useRef(contextPreview()).current;
  const menuSeed = useRef(contextMenuSeed(previewSeed)).current;
  const renameSeed = useRef(renamePreview()).current;
  const listRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowFocusId = useRef<string | null>(null);
  const rowFocusEl = useRef<HTMLElement | null>(null);
  const listedIds = useRef<Set<string> | null>(null);
  const drag = useSplitDrag();
  const minute = useMinuteTick();
  const draftsOpen =
    folderNav.kind === "mailbox" && folderNav.mailbox === "drafts" && showsMail(state) && !state.uiPreview;
  useEffect(() => {
    if (!draftsOpen) return;
    void actions().checkMail("drafts");
  }, [draftsOpen]);

  // Virtual window over the unpinned rows.
  const [win, setWin] = useState<RowWindow>({ start: 0, end: LIST_OVERSCAN_ROWS * 4 });
  const [viewWin, setViewWin] = useState<RowWindow>({ start: 0, end: 12 });
  const [pinsOnScreen, setPinsOnScreen] = useState(true);
  const [focusKeepId, setFocusKeepId] = useState<string | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);
  const geometry = useRef({ offset: 0, viewport: 0 });
  const restCount = useRef(rest.length);
  restCount.current = rest.length;
  const restRef = useRef(rest);
  restRef.current = rest;
  const pinnedCount = useRef(pinned.length);
  pinnedCount.current = pinned.length;
  /** Row parked at the top of the viewport, so a page can sort in without moving what you're reading. */
  const scrollAnchor = useRef<{ id: string; offset: number } | null>(null);
  const [wideRows, setWideRows] = useState(false);
  // A wide pane uses column rows. Search keeps the Thread list shape from Settings.
  const rowsWide = wideRows && !searchQuery;
  // Settings › Thread list › Customize decides the row height, for normal and wide
  // (vertical-mode) rows alike. One height for every thread in the list.
  const tl = prefs.threadList;
  const layout = prefs.threadRowLayout.layout;
  const rowHeight = layoutRowGeometry(layout, tl.density, rowsWide).height;
  const rowHeightRef = useRef(rowHeight);
  rowHeightRef.current = rowHeight;

  const backTopShown = useRef(false);
  const backTopLeaveTimer = useRef(0);
  const [backTop, setBackTop] = useState<"off" | "on" | "leaving">("off");

  const syncBackTop = useCallback((scrollTop: number) => {
    const wanted = backTopWanted(scrollTop, rowHeightRef.current, backTopShown.current);
    if (wanted === backTopShown.current) return;
    backTopShown.current = wanted;
    window.clearTimeout(backTopLeaveTimer.current);
    if (wanted) {
      setBackTop("on");
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setBackTop("off");
      return;
    }
    setBackTop("leaving");
    backTopLeaveTimer.current = window.setTimeout(() => {
      if (!backTopShown.current) setBackTop("off");
    }, 420);
  }, []);

  const rowsTopRef = useRef(0);
  const readRowsTop = () => {
    const scroller = scrollRef.current;
    const rows = rowsRef.current;
    if (!scroller || !rows) return 0;
    return rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  };
  const measureWindow = useCallback((fromScroll = false) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    syncBackTop(scroller.scrollTop);
    if (!fromScroll) rowsTopRef.current = readRowsTop();
    const rowHeight = rowHeightRef.current;
    const rowsTop = rowsTopRef.current;
    geometry.current = { offset: rowsTop, viewport: scroller.clientHeight };
    const next = rowWindow({
      scrollTop: scroller.scrollTop,
      viewportHeight: scroller.clientHeight,
      offset: rowsTop,
      rowHeight,
      count: restCount.current,
    });
    const nextView = rowWindow({
      scrollTop: scroller.scrollTop,
      viewportHeight: scroller.clientHeight,
      offset: rowsTop,
      rowHeight,
      count: restCount.current,
      overscan: 0,
    });
    setWin((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    setViewWin((prev) => (prev.start === nextView.start && prev.end === nextView.end ? prev : nextView));
    const pinsVisible = pinnedCount.current > 0 && scroller.scrollTop < rowsTop;
    setPinsOnScreen((prev) => (prev === pinsVisible ? prev : pinsVisible));
    const list = restRef.current;
    const index = Math.min(list.length - 1, Math.max(0, Math.floor((scroller.scrollTop - rowsTop) / rowHeight)));
    const row = list[index];
    if (!row) return;
    scrollAnchor.current = { id: row.id, offset: rowsTop + index * rowHeight - scroller.scrollTop };
  }, [syncBackTop]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const anchor = scrollAnchor.current;
    measureWindow();
    if (!scroller || !anchor || scroller.scrollTop <= 0) return;
    const index = restIndex.get(anchor.id);
    if (index === undefined) return;
    const next = Math.max(0, geometry.current.offset + index * rowHeightRef.current - anchor.offset);
    if (Math.abs(scroller.scrollTop - next) <= 1) return;
    scroller.scrollTop = next;
    measureWindow();
  }, [measureWindow, rest, pinned.length, listed.length === 0, restIndex]);

  useEffect(() => {
    const pane = listRef.current;
    if (!pane) return;
    const apply = () => setWideRows(pane.clientWidth >= VERTICAL_LAYOUT.wideListMin);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    measureWindow();
  }, [measureWindow, rowHeight]);

  useEffect(() => () => window.clearTimeout(backTopLeaveTimer.current), []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measureWindow(true);
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(() => measureWindow(false));
    observer.observe(scroller);
    if (rowsRef.current?.parentElement) observer.observe(rowsRef.current.parentElement);
    return () => {
      window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [measureWindow]);

  const remoteForPage =
    state.remoteSearch && state.remoteSearch.query === searchQuery
      ? { query: state.remoteSearch.query, exhausted: state.remoteSearch.exhausted }
      : null;
  const olderRequest = loadOlderRequest(
    state.nav,
    searchQuery,
    remoteForPage,
    foldedInboxTabs(prefs),
    resolveTodoLabelId(state.gmailLabels),
  );
  const searchLoadingRef = useRef(false);
  searchLoadingRef.current = Boolean(state.remoteSearch?.loading);
  const olderRequestRef = useRef(olderRequest);
  olderRequestRef.current = olderRequest;
  const showsMailRef = useRef(showsMail(state));
  showsMailRef.current = showsMail(state);
  const listedCount = useRef(listed.length);
  listedCount.current = listed.length;
  const older = useRef({ key: olderKey, busy: false, exhausted: false, misses: 0, away: true });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderStalled, setOlderStalled] = useState(false);
  const [olderExhausted, setOlderExhausted] = useState(false);

  const considerOlder = useCallback(() => {
    const page = older.current;
    const request = olderRequestRef.current;
    if (!request || page.key !== JSON.stringify(request) || page.busy || page.exhausted) return;
    const key = page.key;
    if (!showsMailRef.current) return;
    if (request.kind === "search" && searchLoadingRef.current) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const gap = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    if (gap > OLDER_NEAR_PX) {
      page.away = true;
      setOlderStalled(false);
      return;
    }
    page.away = false;
    if (page.misses >= OLDER_MISS_CAP) {
      setOlderStalled(true);
      return;
    }
    const api = desktopAPI();
    const run =
      request.kind === "search" ? actions().loadMoreSearch() : api?.loadOlder ? api.loadOlder(request) : null;
    if (!run) return;
    page.busy = true;
    const visibleBefore = listedCount.current;
    let failed = false;
    setLoadingOlder(true);
    setOlderStalled(false);
    void run
      .then((result) => {
        if (older.current.key !== key) return;
        if (result.exhausted) {
          older.current.exhausted = true;
          setOlderExhausted(true);
        }
      })
      .catch(() => {
        failed = true;
      })
      .finally(() => {
        if (older.current.key !== key) return;
        older.current.busy = false;
        setLoadingOlder(false);
        // Wait until the new rows have been laid out, then see if this list grew.
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            if (older.current.key !== key || older.current.exhausted) return;
            const el = scrollRef.current;
            const gap = el ? el.scrollHeight - el.clientHeight - el.scrollTop : Infinity;
            const step = olderFollowUp({
              grew: !failed && listedCount.current > visibleBefore,
              misses: older.current.misses,
              gap,
            });
            older.current.misses = step.misses;
            setOlderStalled(step.stalled);
            if (step.again) considerOlder();
          });
        });
      });
  }, []);

  useEffect(() => {
    older.current = { key: olderKey, busy: false, exhausted: false, misses: 0, away: true };
    setLoadingOlder(false);
    setOlderStalled(false);
    setOlderExhausted(false);
  }, [olderKey]);

  const backfill = prefs.backfill;
  const backfillKey = backfill.mode === "threads" ? `threads:${backfill.threads}` : `days:${backfill.days}`;
  useEffect(() => {
    if (!olderKey) return;
    const request = olderRequestRef.current;
    if (!request || request.kind === "search") return;
    const prefixKey = listPrefixKey(state.nav, foldedInboxTabs(prefs), resolveTodoLabelId(state.gmailLabels));
    const have = prefixKey ? (state.listPrefixes?.[prefixKey]?.length ?? 0) : 0;
    const times =
      backfill.mode === "days"
        ? state.conversations.map((conversation) => Date.parse(conversation.lastMessageAt))
        : EMPTY_TIMES;
    void desktopAPI()?.prefetchOlder?.({
      ...request,
      backfill: backfillWire(backfill, have, times, Date.now()),
    });
  }, [olderKey, backfillKey]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onScroll = () => {
      const gap = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      const near = gap <= OLDER_NEAR_PX;
      if (near && older.current.away && !older.current.busy) {
        older.current.misses = 0;
      }
      older.current.away = !near;
      considerOlder();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    considerOlder();
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [considerOlder, olderKey, listed.length]);

  function resumeOlder() {
    older.current.misses = 0;
    setOlderStalled(false);
    considerOlder();
  }

  useEffect(() => {
    registerListViewport({
      reveal(id) {
        const scroller = scrollRef.current;
        const index = restIndex.get(id);
        if (!scroller || index === undefined) return;
        const target = revealScrollTop({
          index,
          rowHeight: rowHeightRef.current,
          offset: geometry.current.offset,
          scrollTop: scroller.scrollTop,
          viewportHeight: scroller.clientHeight,
        });
        if (target !== null) scroller.scrollTop = target;
        setRevealId(id);
      },
    });
    return () => registerListViewport(null);
  }, [restIndex]);

  useEffect(() => {
    if (!revealId) return;
    const timer = window.setTimeout(() => setRevealId(null), 400);
    return () => window.clearTimeout(timer);
  }, [revealId]);

  const rename = useSyncExternalStore(subscribeRenameDialog, getRenameDialog, getRenameDialog);
  const keepAlive = [
    state.selectedID,
    focusKeepId,
    revealId,
    menu?.id,
    rename?.surface === "list" ? rename.id : null,
  ].map((id) => (id ? restIndex.get(id) : undefined));
  const shown = renderedIndexes(win, keepAlive, rest.length);
  const warmKey = visibleViewportIDs(
    pinned.map((conversation) => conversation.id),
    rest.map((conversation) => conversation.id),
    viewWin,
    pinsOnScreen && pinned.length > 0,
  ).join("|");
  useEffect(() => {
    if (!warmKey) {
      warmVisibleThreads([]);
      return;
    }
    warmVisibleThreads(warmKey.split("|"));
  }, [warmKey]);
  useEffect(() => () => warmVisibleThreads([]), []);

  const onMenu = useCallback((id: string, x: number, y: number, returnTo: HTMLElement) => {
    setMenu((open) => (open?.id === id ? null : { id, x, y, returnTo }));
  }, []);
  useEffect(() => {
    setSplitListTarget(listRef.current);
    return () => setSplitListTarget(null);
  }, []);

  useLayoutEffect(() => {
    if (renameSeed.mode === "off") return;
    const row = listRef.current?.querySelector<HTMLElement>(".conv-row, .pin-cell");
    if (!row) return;
    if (renameSeed.mode === "return") {
      restoreContextMenuFocus(row);
      return;
    }
    const id = row.getAttribute("data-conversation-id");
    if (id) openRenameDialog(id, row);
  }, [renameSeed.mode]);

  useLayoutEffect(() => {
    const picker = pickerPreview();
    const contextKind =
      previewSeed.mode === "remind" ? "snooze" : previewSeed.mode === "label" || previewSeed.mode === "empty" ? "label" : null;
    const kind = picker.kind === "off" ? contextKind : picker.kind;
    if (kind) {
      const row = listRef.current?.querySelector<HTMLElement>(".conv-row, .pin-cell");
      const id = row?.getAttribute("data-conversation-id");
      if (row && id) openThreadPicker(kind, id, row, { query: picker.query });
      return;
    }
    if (previewSeed.mode === "off" || previewSeed.mode === "more") return;
    const row = listRef.current?.querySelector<HTMLElement>(".conv-row, .pin-cell");
    if (!row) return;
    if (previewSeed.mode === "return") {
      restoreContextMenuFocus(row);
      return;
    }
    const id = row.getAttribute("data-conversation-id");
    if (!id) return;
    const point = rowMenuPoint(row);
    setMenu({
      id,
      x: point.x,
      y: point.y,
      returnTo: row,
      seeded: true,
    });
  }, [previewSeed.mode]);

  useLayoutEffect(() => {
    if (previewSeed.mode !== "more") return;
    const row =
      listRef.current?.querySelector<HTMLElement>(".conv-row.is-selected, .pin-cell.is-selected") ??
      listRef.current?.querySelector<HTMLElement>(".conv-row, .pin-cell");
    if (!row) return;
    row.classList.add("is-actions-open");
    const more = row.querySelector<HTMLElement>("[data-row-action='more']");
    if (more) void more.offsetWidth;
    more?.focus({ preventScroll: true });
  }, [previewSeed.mode]);

  useEffect(() => {
    registerListConversationMenu((id, row, seed) => {
      const point = rowMenuPoint(row);
      setMenu({
        id,
        x: point.x,
        y: point.y,
        returnTo: contextMenuReturnTarget(row) ?? row,
        submenu: seed?.submenu ?? null,
      });
    });
    return () => {
      registerListConversationMenu(null);
    };
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let recover = 0;
    const onFocusIn = (event: FocusEvent) => {
      const row =
        event.target instanceof Element ? event.target.closest<HTMLElement>(".conv-row, .pin-cell") : null;
      if (!row || !list.contains(row)) return;
      rowFocusId.current = row.getAttribute("data-conversation-id");
      rowFocusEl.current = row;
      // Keep the focused row mounted even if the list scrolls it out of the window.
      setFocusKeepId((prev) => (prev === rowFocusId.current ? prev : rowFocusId.current));
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && list.contains(next)) return;
      if (next instanceof HTMLElement && next !== document.body && next !== document.documentElement) {
        rowFocusId.current = null;
        rowFocusEl.current = null;
        setFocusKeepId(null);
        return;
      }
      const id = rowFocusId.current;
      const el = rowFocusEl.current;
      window.cancelAnimationFrame(recover);
      // Pin replaces the row without changing which conversations are listed, so the
      // selection effect does not run. Follow the same conversation once the new row exists.
      recover = window.requestAnimationFrame(() => {
        if (!id || rowFocusId.current !== id) return;
        const active = document.activeElement;
        const lost =
          !(active instanceof HTMLElement) ||
          !active.isConnected ||
          active === document.body ||
          active === document.documentElement;
        if (!lost || el?.isConnected) return;
        const replacement = rowById(list, id);
        if (!replacement) return;
        placeListFocus(replacement);
        rowFocusId.current = id;
        rowFocusEl.current = replacement;
      });
    };
    list.addEventListener("focusin", onFocusIn);
    list.addEventListener("focusout", onFocusOut);
    return () => {
      window.cancelAnimationFrame(recover);
      list.removeEventListener("focusin", onFocusIn);
      list.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  const listedKey = useMemo(() => listed.map((conversation) => conversation.id).join("\n"), [listed]);
  useLayoutEffect(() => {
    pruneToVisible(listedKey ? listedKey.split("\n") : []);
  }, [listedKey]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const ids = listedKey ? listedKey.split("\n") : [];
    const previous = listedIds.current;
    listedIds.current = new Set(ids);
    const rowRemoved = previous ? [...previous].some((id) => !listedIds.current?.has(id)) : false;
    const active = document.activeElement;
    const activeEl = active instanceof HTMLElement ? active : null;
    const fromRow =
      activeEl && list.contains(activeEl) ? activeEl.closest<HTMLElement>(".conv-row, .pin-cell") : null;
    const focusLost =
      !activeEl ||
      !activeEl.isConnected ||
      activeEl === document.body ||
      activeEl === document.documentElement;
    const selectedRow = rowById(list, state.selectedID);
    const action = listFocusAction({
      activeInRow: Boolean(fromRow),
      activeIsSelected: Boolean(fromRow && selectedRow && fromRow === selectedRow),
      hadRowFocus: Boolean(rowFocusId.current),
      rowRemoved,
      focusLost,
      hasSelectedRow: Boolean(selectedRow),
    });
    if (action === "focus-selected" && selectedRow) {
      placeListFocus(selectedRow);
      rowFocusId.current = state.selectedID;
      rowFocusEl.current = selectedRow;
      return;
    }
    if (action === "focus-landing") {
      const landing =
        list.querySelector<HTMLElement>(".empty-connect") ??
        list.querySelector<HTMLElement>(".list-header-actions [aria-label='Search']");
      if (landing) placeListFocus(landing);
      rowFocusId.current = null;
      rowFocusEl.current = null;
    }
  }, [listedKey, state.selectedID]);
  useLayoutEffect(() => {
    if (!forwardRowID || !listRef.current) return;
    rowById(listRef.current, forwardRowID)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [forwardRowID]);

  const navResolved = resolveNav(state.nav, prefs.inboxSortMode);
  const remoteHere = remoteNavCount(state.labelCounts, navResolved);
  const listStillRemote =
    listed.length === 0 &&
    !olderExhausted &&
    !state.authError &&
    remoteHere !== null &&
    remoteHere > 0 &&
    Boolean(olderRequest);

  // t3code-style list motion: archive/new-mail rows fade+travel while
  // siblings FLIP-slide (150ms ease-out, WAAPI). Only rendered (virtual
  // window) rows animate; nav/search changes and bulk updates snap.
  const listMotionPrev = useRef<{ key: string; ids: string[]; rendered: Set<string>; els: Map<string, HTMLElement> } | null>(null);
  const listMotionKey = `${JSON.stringify(state.nav)}|${searchQuery}|${rowHeight}`;
  useLayoutEffect(() => {
    const container = rowsRef.current;
    const ids = rest.map((c) => c.id);
    const renderedEls = new Map<string, HTMLElement>();
    container?.querySelectorAll<HTMLElement>(".conv-row[data-conversation-id]:not(.is-list-ghost)").forEach((el) => {
      renderedEls.set(el.dataset.conversationId!, el);
    });
    const prev = listMotionPrev.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prev && prev.key === listMotionKey && container) {
      const plan = planListMotion({
        prevIds: prev.ids,
        nextIds: ids,
        rendered: new Set(renderedEls.keys()),
        prevRendered: prev.rendered,
        rowHeight,
      });
      if (shouldAnimateListMotion(plan, reduced)) {
        // Pin every animation to the current timeline tick so motion starts
        // in the same frame as the data change, not on the next frame's
        // animation update (the perceived slight delay).
        const startTime = document.timeline.currentTime;
        const startNow = (animation: Animation | undefined) => {
          if (animation && typeof startTime === "number") animation.startTime = startTime;
        };
        for (const move of plan.moves) {
          startNow(renderedEls.get(move.id)?.animate(
            [{ transform: `translateY(${move.offset}px)` }, { transform: "translateY(0px)" }],
            LIST_MOTION_TIMING,
          ));
        }
        for (const enter of plan.enters) {
          startNow(renderedEls.get(enter.id)?.animate(
            [
              { opacity: 0, transform: `translateY(${enter.travel}px)` },
              { opacity: 1, transform: "translateY(0px)" },
            ],
            LIST_MOTION_TIMING,
          ));
        }
        for (const exit of plan.exits) {
          const source = prev.els.get(exit.id);
          if (!source) continue;
          const clone = source.cloneNode(true) as HTMLElement;
          clone.removeAttribute("data-conversation-id");
          clone.removeAttribute("id");
          clone.setAttribute("aria-hidden", "true");
          clone.inert = true;
          clone.classList.add("is-list-ghost");
          clone.style.top = `${exit.top}px`;
          container.append(clone);
          const animation = clone.animate(
            [
              { opacity: 1, transform: "translateY(0px)" },
              { opacity: 0, transform: `translateY(${exit.travel}px)` },
            ],
            LIST_MOTION_TIMING,
          );
          startNow(animation);
          animation.addEventListener("finish", () => clone.remove(), { once: true });
          animation.addEventListener("cancel", () => clone.remove(), { once: true });
        }
      }
    }
    listMotionPrev.current = { key: listMotionKey, ids, rendered: new Set(renderedEls.keys()), els: renderedEls };
  }, [rest, shown, listMotionKey, rowHeight]);

  const rowCommon = {
    tl,
    layout,
    hoverSide: prefs.rowQuickActions.side,
    wide: rowsWide,
    people: rowPeople,
    labels: state.gmailLabels,
    onMenu,
    minute,
    terms: searchTerms,
    searching: Boolean(searchQuery),
  };
  const renamingId = rename?.surface === "list" ? rename.id : null;

  return (
    <section
      ref={listRef}
      className={["list-pane", drag.zone?.type === "eject" ? "is-eject-target" : "", rowsWide ? "is-wide" : "", prefs.sidebarOpen ? "" : "is-sidebar-closed"].filter(Boolean).join(" ")}
    >
      <PanelResizeHandle panel="conversationList" edge="end" />
      <header className="list-header">
        <div className="list-title-block">
          {searchQuery ? (
            <button
              type="button"
              className="list-title list-search-title"
              title="Edit search"
              aria-label={`Edit search ${searchQuery}`}
              onClick={onSearch}
            >
              {searchQuery}
              {state.remoteSearch?.query === searchQuery && state.remoteSearch.loading ? " · Searching Gmail" : null}
              {state.remoteSearch?.query === searchQuery && state.remoteSearch.error ? " · Couldn’t search Gmail" : null}
            </button>
          ) : (
            <div className="list-title">{title}</div>
          )}
          {firstSyncing ? (
            <div className="list-sync-label" title={state.syncLabel}>
              {state.syncLabel}
            </div>
          ) : null}
        </div>
        <div className="list-header-actions">
          {searchQuery ? (
            <button
              className="icon-btn list-header-btn"
              type="button"
              aria-label="Clear search"
              data-clear-search=""
              title="Clear search"
              onClick={() => actions().setSearch("")}
            >
              <Icon name="close" />
            </button>
          ) : null}
          {emptyFolderLabel ? (
            <button
              className="list-header-text-btn is-danger"
              type="button"
              title={emptyFolderLabel}
              aria-label={emptyFolderLabel}
              onClick={() => emptyListedFolder()}
            >
              {emptyFolderLabel}
            </button>
          ) : null}
          <button
            className="icon-btn list-header-btn"
            type="button"
            title="Search"
            aria-label="Search"
            onClick={onSearch}
          >
            <Icon name="search" />
          </button>
        </div>
      </header>
      {firstSyncing ? (
        <div
          className="list-sync-progress"
          role="progressbar"
          aria-label={state.syncLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(state.syncFraction * 100)}
        >
          <span style={{ width: `${Math.round(Math.min(1, Math.max(0.02, state.syncFraction)) * 100)}%` }} />
        </div>
      ) : null}
      {multi.ids.length > 0 ? <SelectionBar ids={multi.ids} /> : null}
      <div className="list-scroll-wrap">
      <div className="list-scroll" ref={scrollRef}>
        {listed.length === 0 ? (
          firstSyncFailed ? null : listStillRemote || vacant.tone === "loading" ? (
            <ListSkeleton label={listStillRemote ? (navResolved.kind === "unread" ? "Loading unread" : "Loading mail") : vacant.title} />
          ) : (
            <EmptyState
              tone={vacant.tone}
              title={vacant.title}
              detail={vacant.detail}
              hint={emptyHint(vacant.action)}
              art={vacant.art ? <EmptyIllustration name={vacant.art} /> : undefined}
            />
          )
        ) : (
          <>
            {pinned.length > 0 ? (
              <div className="pin-grid">
                {pinned.map((c) => (
                  <PinCell
                    key={c.id}
                    conversation={c}
                    selected={rowIsActive(c.id, state.selectedID, forwardRowID)}
                    slot={slots.get(c.id) ?? null}
                    checked={checkedIds.has(c.id)}
                    actionsOpen={menu?.id === c.id}
                    renaming={renamingId === c.id}
                    {...rowCommon}
                  />
                ))}
              </div>
            ) : null}
            <div
              ref={rowsRef}
              className="list-rows"
              style={{ height: rowsHeight(rest.length, rowHeightRef.current), "--conv-row-height": `${rowHeightRef.current}px` } as CSSProperties}
            >
              {shown.map((index) => {
                const c = rest[index]!;
                return (
                  <ConversationRow
                    key={c.id}
                    conversation={c}
                    messages={state.messages[c.id] ?? NO_MESSAGES}
                    top={index * rowHeightRef.current}
                    selected={rowIsActive(c.id, state.selectedID, forwardRowID)}
                    slot={slots.get(c.id) ?? null}
                    checked={checkedIds.has(c.id)}
                    actionsOpen={menu?.id === c.id}
                    renaming={renamingId === c.id}
                    {...rowCommon}
                  />
                );
              })}
            </div>
            {firstSyncing ? <ListSkeleton label={state.syncLabel} trailing /> : null}
          </>
        )}
        {olderRequest && showsMail(state) && !firstSyncing && !firstSyncFailed && !olderExhausted ? (
          <div className="list-older" aria-live="polite">
            {olderStalled && !loadingOlder ? (
              <button type="button" onClick={resumeOlder}>
                {olderRequest.kind === "search" ? "Search further" : "Load older mail"}
              </button>
            ) : (
              <span>{olderRequest.kind === "search" ? "Searching Gmail…" : "Loading older mail…"}</span>
            )}
          </div>
        ) : null}
      </div>
      {backTop !== "off" ? (
        <div className="list-back-top-slot">
          <button
            className={backTop === "leaving" ? "list-back-top is-leaving" : "list-back-top"}
            type="button"
            onClick={() => {
              const scroller = scrollRef.current;
              if (!scroller) return;
              const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              scroller.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
            }}
          >
            <Icon name="chevronUp" size={14} />
            Back to top
          </button>
        </div>
      ) : null}
      </div>
      {menu ? (
        (() => {
          const conversation =
            state.conversations.find((c) => c.id === menu.id) ?? listed.find((c) => c.id === menu.id);
          if (!conversation) return null;
          return (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              returnTo={menu.returnTo}
              initialItemLabel={menu.seeded ? menuSeed.item : null}
              openSubmenuLabel={menu.submenu ?? (menu.seeded ? menuSeed.submenu : null)}
              onClose={() => setMenu(null)}
            >
              <ConversationActionsMenu
                state={state}
                conversation={conversation}
                onClose={() => setMenu(null)}
                onRename={() => openRenameDialog(menu.id, menu.returnTo)}
                onOpenPicker={(kind) => openPickerFrom(kind, conversation.id, menu.returnTo)}
                onViewRaw={(section) =>
                  setThreadRaw({ conversationID: conversation.id, section, returnTo: menu.returnTo })
                }
                restore={menu.returnTo}
              />
            </ContextMenu>
          );
        })()
      ) : null}
      {threadRaw
        ? (() => {
            const conversation = state.conversations.find((item) => item.id === threadRaw.conversationID);
            if (!conversation) return null;
            return (
              <RawMessageSheet
                state={state}
                conversation={conversation}
                messages={state.messages[conversation.id] ?? []}
                section={threadRaw.section}
                focusKey={threadRaw.section}
                returnFocus={threadRaw.returnTo}
                onSection={(section) => setThreadRaw((prev) => (prev ? { ...prev, section } : prev))}
                onClose={() => setThreadRaw(null)}
              />
            );
          })()
        : null}
    </section>
  );
});

function useMinuteTick(): number {
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const timer = window.setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return minute;
}

const NO_MESSAGES: Message[] = [];
const NO_CONVERSATIONS: Conversation[] = [];

type RowSlot = NonNullable<ReturnType<typeof splitSlotFor>>;

function openPickerFrom(kind: ThreadPickerKind, id: string, anchor: HTMLElement | null) {
  if (anchor && openThreadPicker(kind, id, anchor)) return;
  if (kind === "label") requestOpenLabel(id);
  else if (kind === "snooze") requestOpenRemind(id);
  else requestOpenMove(id);
}

const SELECTION_KEYS = ["conversations", "selectedID"] as const;

function SelectionBar({ ids }: { ids: string[] }) {
  const state = useAppPick(SELECTION_KEYS);
  useShortcutBindings();
  const mailbox = state.conversations.find((conversation) => conversation.id === ids[0])?.mailbox;
  const archiveLabel = mailbox === "archive" ? "Restore" : mailbox === "spam" ? "Not spam" : "Archive";
  const anchor = ids.includes(state.selectedID ?? "") ? state.selectedID! : ids[0]!;
  const canLeave = mailbox !== "trash" && mailbox !== "spam";
  const slot = typeof document === "undefined" ? null : document.getElementById("shell-select-actions");
  if (!slot) return null;

  return createPortal(
    <div className="list-select-bar" role="toolbar" aria-label="Selection">
      <span className="list-select-count">{ids.length === 1 ? "1 selected" : `${ids.length} selected`}</span>
      <div className="list-select-actions">
        {mailbox !== "trash" ? (
          <SelectAction label={archiveLabel} tone="archive" binding="archive" onClick={() => bulkArchive(ids)} />
        ) : null}
        <SelectAction label="Unread" binding="markUnread" onClick={() => bulkMarkUnread(ids)} />
        <SelectAction label="Read" binding="markRead" onClick={() => bulkMarkRead(ids)} />
        <SelectAction label="Forward" binding="forwardMessage" onClick={() => void bulkForward(ids)} />
        <SelectAction label="Label" binding="openLabel" onClick={(event) => openPickerFrom("label", anchor, event.currentTarget)} />
        {canLeave ? (
          <SelectAction
            label="Remind"
            binding="remindLater"
            onClick={(event) => openPickerFrom("snooze", anchor, event.currentTarget)}
          />
        ) : null}
        <SelectAction label="Move" binding="moveToFolder" onClick={(event) => openPickerFrom("move", anchor, event.currentTarget)} />
        {canLeave ? <SelectAction label="Spam" binding="spam" onClick={() => bulkSpam(ids)} /> : null}
        <SelectAction label="Delete" tone="delete" binding="trash" onClick={() => bulkTrash(ids)} />
        {ids.length < listedConversations().length ? (
          <SelectAction label="Select all" binding="selectAllVisible" onClick={() => selectAllVisibleRows(state.selectedID)} />
        ) : null}
      </div>
      <button
        className="list-select-clear"
        type="button"
        aria-label="Clear selection"
        onClick={() => clearRowSelection(state.selectedID)}
      >
      </button>
    </div>,
    slot,
  );
}

function SelectAction({
  label,
  tone,
  onClick,
}: {
  label: string;
  tone?: "archive" | "delete";
  binding: Parameters<typeof getBinding>[0];
  onClick: (event: { currentTarget: HTMLButtonElement }) => void;
}) {
  return (
    <button
      className={tone ? `list-select-action is-${tone}` : "list-select-action"}
      type="button"
      aria-label={label}
      onClick={onClick}
    >
      <span className="list-select-name">{label}</span>
    </button>
  );
}

function runThreadDoubleClick(id: string, anchor: HTMLElement) {
  const action: ThreadDoubleClick = getAppPrefs().threadDoubleClick;
  if (action === "rename") openRenameDialog(id, anchor);
  else if (action === "archive") actions().archive(id);
  else if (action === "unread") actions().markUnread(id);
  else if (action === "pop") popOutThread(id);
}

function runThreadMiddleClick(id: string, anchor: HTMLElement, clientX: number, clientY: number) {
  const action: ThreadMiddleClick = getAppPrefs().threadMiddleClick;
  if (action === "none") return;
  if (action === "rename") {
    openRenameDialog(id, anchor);
    return;
  }
  const state = getState();
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) return;
  const ran = runRowQuick(action, conversation, resolveTodoLabelId(state.gmailLabels), anchor);
  if (ran && (action === "archive" || action === "trash" || action === "spam")) holdQuickRow(clientX, clientY);
}

/** Stop the scroll orb, then run the middle-click setting. Buttons in the row keep their own click. */
function onThreadMiddleClick(id: string, event: ReactMouseEvent<HTMLElement>) {
  if (event.button !== 1) return;
  event.preventDefault();
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("button, input, a, .name-rename")) return;
  runThreadMiddleClick(id, event.currentTarget, event.clientX, event.clientY);
}

function stopMiddleAutoscroll(event: ReactMouseEvent) {
  if (event.button === 1) event.preventDefault();
}

type RowProps = {
  conversation: Conversation;
  tl: ThreadListSettings;
  layout: ThreadRowLayout;
  hoverSide: RowQuickSide;
  wide: boolean;
  people: RowPeople;
  labels: GmailLabel[];
  selected: boolean;
  slot: RowSlot | null;
  checked: boolean;
  actionsOpen: boolean;
  renaming: boolean;
  /** Changes once a minute so relative times ("2m", "Yesterday") refresh on rows that are otherwise memoized. */
  minute: number;
  terms: readonly string[];
  searching?: boolean;
  onMenu: (id: string, x: number, y: number, returnTo: HTMLElement) => void;
};

function DraftMark() {
  return (
    <span className="conv-draft-mark" title="Draft" aria-label="Draft">
      <Icon name="drafts" size={12} />
    </span>
  );
}

function useDraftIcon(id: string, scheduled: boolean, timeShowsDraft: boolean, hasDraftFlag: boolean, anyMessageDraft: boolean) {
  const replyText = useReplyDraftHasText(id);
  const draftFiles = useAppSelector((state) => state.draftAttachmentsByThread[id]?.length ?? 0);
  return listRowNeedsDraftIcon({
    scheduled,
    timeShowsDraft,
    hasDraftFlag,
    anyMessageDraft,
    replyText,
    draftFiles,
  });
}

/** True while a Finder drag is over this row, per the global drag state.
 *  Gating on it (not just the row's own dragleave) keeps a missed leave
 *  from stranding the ring after the pointer moves into the thread pane. */
function useOsRowHot(id: string): boolean {
  return useSyncExternalStore(
    subscribeOsFileDrag,
    () => {
      const drag = osFileDragState();
      return drag.active && drag.overRow && drag.rowId === id;
    },
    () => false,
  );
}

const PinCell = memo(function PinCell({
  conversation,
  people: state,
  labels,
  selected,
  slot,
  checked,
  actionsOpen,
  renaming,
  terms,
  onMenu: openMenu,
}: RowProps) {
  const self = selfEmailSet(state.account);
  const showDraftIcon = useDraftIcon(
    conversation.id,
    Boolean(conversation.scheduledAt),
    false,
    Boolean(conversation.hasDraft),
    false,
  );
  const esignTitle = conversation.invite || conversation.localTitle?.trim() ? null : esignDocumentTitle(conversation.subject);
  const title = esignTitle || conversationTitle(conversation, state.people, self);
  const drag = useSplitDrag();
  const attachDrop = useAttachmentDrop(conversation.id, { files: true });
  const osRowHot = useOsRowHot(conversation.id);
  const source = drag.active && drag.conversationID === conversation.id;
  const splitOpen = Boolean(slot);
  const onMenu = (x: number, y: number, returnTo: HTMLElement) => openMenu(conversation.id, x, y, returnTo);
  const open = () => {
    if (closeOpenForward(conversation.id)) return;
    actions().selectConversation(conversation.id);
  };
  const openFromKeys = () => {
    open();
    focusReadingAfterThreadChange();
  };
  return (
    <div
      className={[
        "pin-cell",
        selected || splitOpen ? "is-selected" : "",
        checked ? "is-checked" : "",
        conversation.unread ? "is-unread" : "",
        splitOpen ? "is-split" : "",
        source ? "is-split-source" : "",
        actionsOpen ? "is-actions-open" : "",
        attachDrop.over ? "is-attach-drop" : "",
        attachDrop.file && osRowHot ? (attachDrop.invalid ? "is-file-drop is-invalid" : "is-file-drop") : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-conversation-id={conversation.id}
      data-drop-sender={title}
      data-drop-subject={title}
      role="button"
      tabIndex={0}
      aria-selected={checked}
      onMouseDown={stopMiddleAutoscroll}
      onAuxClick={(event) => onThreadMiddleClick(conversation.id, event)}
      onPointerDown={(event) => {
        if (event.button === 0) warmThreadNow(conversation.id);
        paintSelectionNow(event);
        beginRowSplitDrag(event, state, conversation, "");
      }}
      onPointerEnter={() => warmThreadOnHover(conversation.id)}
      onPointerLeave={() => leaveThreadHover(conversation.id)}
      onClick={(event) => clickConversation(event, conversation.id)}
      onDoubleClick={(event) => runThreadDoubleClick(conversation.id, event.currentTarget)}
      onContextMenu={(e) => {
        e.preventDefault();
        const opener = contextMenuReturnTarget(e.currentTarget);
        if (opener) onMenu(e.clientX, e.clientY, opener);
      }}
      onKeyDown={(e) => handleRowChromeKeys(e, { onOpen: openFromKeys, onOpenMenu: onMenu })}
      onDragEnter={attachDrop.onDragEnter}
      onDragOver={attachDrop.onDragOver}
      onDragLeave={attachDrop.onDragLeave}
      onDrop={attachDrop.onDrop}
    >
      <span className={conversation.unread ? "pin-dot" : "pin-dot is-off"} />
      {slot ? (
        <span className="pin-split-slot" title={slot.label} aria-label={slot.label}>
          <SplitSlotIcon kind={slot.kind} index={slot.index} stack={slot.stack} size={13} />
        </span>
      ) : null}
      <PinnedAvatarCluster people={rowPeopleFor(state, conversation)} diameter={46} />
      <span className="pin-title">
        {showDraftIcon ? <DraftMark /> : null}
        {conversation.forkParentID ? <Icon name="fork" size={11} /> : null}
        {renaming ? (
          <ThreadRenameField id={conversation.id} value={title} wellClassName="conv-rename-well" />
        ) : (
          <HighlightedText text={title} terms={terms} />
        )}
      </span>
      <ConversationLabelMarks labels={userLabelsOn(conversation, labels)} size={9} />
      <OverflowMoreButton menuOpen={actionsOpen} className="pin-more" onOpenMenu={onMenu} />
    </div>
  );
});

function OverflowMoreButton({
  menuOpen,
  className,
  onOpenMenu,
}: {
  menuOpen: boolean;
  className: string;
  onOpenMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  return (
    <button
      className={menuOpen ? `${className} is-on` : className}
      type="button"
      data-row-action="more"
      title="Conversation actions"
      aria-label="Conversation actions"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const button = event.currentTarget;
        const row = button.closest<HTMLElement>(".conv-row, .pin-cell");
        if (!row) return;
        const point = rowMenuPoint(row);
        onOpenMenu(point.x, point.y, button);
      }}
    >
      <Icon name="more" size={14} />
    </button>
  );
}

/** One list row. Memoized: it re-renders only when its own conversation, messages, flags or the roster change. */
const ConversationRow = memo(function ConversationRow({
  conversation,
  tl,
  layout,
  hoverSide,
  wide,
  messages,
  top,
  people: state,
  labels,
  selected,
  slot,
  checked,
  actionsOpen,
  renaming,
  terms,
  searching,
  onMenu: openMenu,
}: RowProps & { messages: Message[]; top: number }) {
  const drag = useSplitDrag();
  const attachDrop = useAttachmentDrop(conversation.id, { files: true });
  const osRowHot = useOsRowHot(conversation.id);
  const source = drag.active && drag.conversationID === conversation.id;
  const splitOpen = Boolean(slot);
  const onMenu = (x: number, y: number, returnTo: HTMLElement) => openMenu(conversation.id, x, y, returnTo);
  const loaded = messages.length > 0;
  const rawPreview = loaded ? snippet(messages) : presentReactionPreview(conversation.preview ?? "");
  const esignList = presentEsignList({
    subject: conversation.subject,
    preview: rawPreview,
    localTitle: conversation.localTitle,
    messages: loaded ? messages : undefined,
    stored: conversation.esign,
  });
  const preview = esignList?.preview ?? rawPreview;
  const otpCode = esignList ? null : otpCodeForThread(conversation.subject, loaded ? messages : undefined, rawPreview);
  const last = loaded ? visibleThreadMessages(messages).at(-1) : undefined;
  const sub = Boolean(conversation.forwardParentID);
  const unreadReactionAt = sub ? newestUnreadReactionAt(messages, conversation.lastMessageAt) : 0;
  const unread = conversation.unread || unreadReactionAt > 0;
  const subLabel = sub ? forwardRowLabel(state, conversation, messages, last) : null;
  const senderName = subLabel?.lead ?? listSenderName(state, conversation, last);
  const sender = esignList ? senderName.replace(/\s*\(via Google Workspace eSignatures\)\s*$/i, "") : senderName;
  const subject = conversation.invite
    ? inviteRowTitle(conversation)
    : esignList?.title || conversation.localTitle?.trim() || conversation.subject.trim();
  const detail = subLabel
    ? subLabel.preview || subject || "(no subject)"
    : terms.length > 0
      ? searchListLine(subject, preview, messages, terms)
      : subject || preview || "(no subject)";
  const attachCount = loaded
    ? messages.reduce((count, message) => count + visibleAttachments(message).length, 0)
    : (conversation.attachmentCount ?? 0);
  const messageCount = loaded ? visibleThreadMessages(messages).length : (conversation.messageCount ?? 0);
  const faceScheduled = !loaded && Boolean(conversation.scheduledAt);
  const faceDraft = !loaded && Boolean(conversation.hasDraft) && !conversation.scheduledAt;
  const timeShowsDraft = Boolean((last?.isDraft && !last.scheduledAt) || faceDraft);
  const showDraftIcon = useDraftIcon(
    conversation.id,
    Boolean(conversation.scheduledAt || last?.scheduledAt || faceScheduled),
    timeShowsDraft,
    Boolean(conversation.hasDraft),
    messages.some((message) => message.isDraft && !message.scheduledAt),
  );
  const rowLabels = userLabelsOn(conversation, labels);
  const todoLabelId = resolveTodoLabelId(labels);
  const todoOn = conversationHasTodo(conversation, todoLabelId);
  const { todoLingerId } = useAppPick(["todoLingerId"]);
  const todoLinger = todoLingerId === conversation.id;
  const trashChip =
    searching && conversation.mailbox === "trash" ? (
      <span className="conv-mailbox-chip" title="In Trash">
        <Icon name="trash" size={10} />
        Trash
      </span>
    ) : null;
  const todoNode = todoLinger ? (
    <span className="conv-todo-chip is-replied" title="Replied and removed from To do">
      <Icon name="todoCheck" size={10} />
      Replied · removed
    </span>
  ) : undefined;
  const geo = layoutRowGeometry(layout, tl.density, wide);
  const geometry = { avatar: ([20, 22, 28] as const)[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1] };
  const fromEmail = (last?.from || conversation.lastFrom || "").trim();
  const subPerson = sub ? forwardSenderFace(state, fromEmail) : null;
  const face = subPerson ?? (itemVisible(layout, "avatar") ? (rowPeopleFor(state, conversation)[0] ?? null) : null);
  const open = () => {
    if (conversation.forwardParentID) openForwardFromList(conversation);
    else if (!closeOpenForward(conversation.id)) actions().selectConversation(conversation.id);
  };
  const openFromKeys = () => {
    open();
    focusReadingAfterThreadChange();
  };

  return (
    <div
      style={{ top, "--tl-pad": `${geo.pad}px`, "--tl-first-lh": `${geo.firstLine}px`, "--tl-hover-top": `${geo.hoverTop}px`, "--tl-hover-h": `${geo.hoverHeight}px` } as CSSProperties}
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      data-hover-side={hoverSide}
      data-hover-replaces-time={hoverClusterReplacesTime(layout, hoverSide) || undefined}
      className={[
        "conv-row",
        "tl-row",
        wide ? "is-wide" : "",
        selected || splitOpen ? "is-selected" : "",
        checked ? "is-checked" : "",
        splitOpen ? "is-split" : "",
        source ? "is-split-source" : "",
        unread ? "is-unread" : "",
        sub ? "is-forward-sub" : "",
        actionsOpen ? "is-actions-open" : "",
        attachDrop.over ? "is-attach-drop" : "",
        attachDrop.file && osRowHot ? (attachDrop.invalid ? "is-file-drop is-invalid" : "is-file-drop") : "",
        todoLinger ? "is-todo-linger" : "",
      ].join(" ")}
      data-conversation-id={conversation.id}
      data-drop-sender={sender}
      data-drop-subject={subject || detail}
      role="button"
      tabIndex={0}
      aria-selected={checked}
      onMouseDown={stopMiddleAutoscroll}
      onAuxClick={(event) => onThreadMiddleClick(conversation.id, event)}
      onPointerDown={(event) => {
        if (event.button === 0) warmThreadNow(conversation.id);
        if (!sub) paintSelectionNow(event);
        if (sub) return;
        beginRowSplitDrag(event, state, conversation, preview);
      }}
      onPointerEnter={() => {
        warmThreadOnHover(conversation.id);
        if (conversation.forwardParentID) warmThreadOnHover(conversation.forwardParentID);
      }}
      onPointerLeave={() => leaveThreadHover(conversation.id)}
      onClick={(event) => {
        if (sub) {
          if (consumeSplitDragClick()) return;
          open();
          event.currentTarget.focus({ preventScroll: true });
          return;
        }
        clickConversation(event, conversation.id);
      }}
      onDoubleClick={(event) => {
        if (sub) {
          open();
          return;
        }
        runThreadDoubleClick(conversation.id, event.currentTarget);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const opener = contextMenuReturnTarget(e.currentTarget);
        if (opener) onMenu(e.clientX, e.clientY, opener);
      }}
      onKeyDown={(e) => handleRowChromeKeys(e, { onOpen: openFromKeys, onOpenMenu: onMenu })}
      onDragEnter={attachDrop.onDragEnter}
      onDragOver={attachDrop.onDragOver}
      onDragLeave={attachDrop.onDragLeave}
      onDrop={attachDrop.onDrop}
    >
      <RowQuickActions conversation={conversation} more={<OverflowMoreButton menuOpen={actionsOpen} className="conv-more" onOpenMenu={onMenu} />} />
      <ThreadRowBody
        tl={tl}
        layout={layout}
        wide={wide}
        unread={unread}
        pinned={Boolean(conversation.pinnedAt)}
        sentLast={conversationSentLast(conversation, loaded ? messages : undefined, selfEmailSet(state.account, state.google?.email))}
        muted={isThreadMuted(conversation.id)}
        todoOn={todoOn}
        todoNode={todoNode}
        senderEmail={fromEmail || undefined}
        sender={
          subLabel ? (
            <>
              <HighlightedText text={subLabel.lead} terms={terms} />
              {subLabel.to ? <span className="conv-forward-mark"> in Fwd to {subLabel.to}</span> : <span className="conv-forward-mark"> in Fwd</span>}
            </>
          ) : (
            <HighlightedText text={sender} terms={terms} />
          )
        }
        senderMarks={
          <>
            {showDraftIcon ? <DraftMark /> : null}
            {conversation.forkParentID ? (
              <span className="conv-fork" title="Split from another thread">
                <Icon name="fork" size={12} />
              </span>
            ) : null}
            {slot ? (
              <span className="conv-split-slot" title={slot.label} aria-label={slot.label}>
                <SplitSlotIcon kind={slot.kind} index={slot.index} stack={slot.stack} />
              </span>
            ) : null}
          </>
        }
        subject={
          renaming ? (
            <ThreadRenameField
              id={conversation.id}
              value={conversationTitle(conversation, state.people, selfEmailSet(state.account))}
              wellClassName="conv-rename-well"
            />
          ) : (
            <HighlightedText text={detail} terms={terms} />
          )
        }
        subjectEmpty={!renaming && (!detail || detail === "(no subject)")}
        preview={
          subLabel ? (
            ""
          ) : esignList ? (
            <EsignListStatus mark={esignList.mark} />
          ) : otpCode ? (
            <OtpCopy code={otpCode} size="list" />
          ) : (
            preview
          )
        }
        hasPreview={!subLabel && (Boolean(esignList) || Boolean(otpCode) || (Boolean(preview) && preview !== detail))}
        invite={conversation.invite}
        timeClassName={last?.scheduledAt || faceScheduled ? "is-scheduled" : last?.isDraft || faceDraft ? "is-draft" : undefined}
        timeTitle={
          last?.scheduledAt || faceScheduled
            ? `Scheduled to send ${new Date(last?.scheduledAt || conversation.scheduledAt || "").toLocaleString()}`
            : last?.isDraft || faceDraft
              ? "Draft"
              : undefined
        }
        time={
          <>
            {last ? <ReviewBadge messageId={last.id} /> : null}
            {last?.scheduledAt || faceScheduled ? (
              <>
                <Icon name="snooze" size={11} />
                {messageTime(last?.scheduledAt || conversation.scheduledAt || conversation.lastMessageAt)}
              </>
            ) : last?.isDraft || faceDraft ? (
              <>
                <Icon name="drafts" size={11} />
                Draft
              </>
            ) : (
              relativeListTime(rowTime(conversation.lastMessageAt, unreadReactionAt))
            )}
          </>
        }
        attachCount={attachCount}
        messageCount={messageCount}
        labels={rowLabels.length > 0 ? <ListLabelChips labels={rowLabels} /> : undefined}
        labelsCount={rowLabels.length}
        labelMarks={trashChip ?? undefined}
        avatar={face ? <Avatar person={face} size={geometry.avatar} /> : null}
        showAvatar={Boolean(subPerson)}
        mark={
          sub ? (
            <span className="conv-forward-elbow" title="Forwarded from the thread above" aria-hidden>
              <CornerDownRight size={14} strokeWidth={1.75} />
            </span>
          ) : null
        }
      />
    </div>
  );
});

function ListLabelChips({ labels }: { labels: GmailLabel[] }) {
  if (labels.length === 0) return null;
  const shown = labels.slice(0, 3);
  const extra = labels.length - shown.length;
  return (
    <span className="conv-labels" aria-label={labels.map((label) => label.name).join(", ")}>
      {shown.map((label) => (
        <span key={label.id} className="conv-label" title={label.name}>
          <span className="conv-label-dot" style={{ background: labelSwatch(label) }} />
        </span>
      ))}
      {extra > 0 ? <span className="conv-count">+{extra}</span> : null}
    </span>
  );
}

function rowsWithForwardChildren(listed: Conversation[], conversations: Conversation[]): {
  pinned: Conversation[];
  rest: Conversation[];
} {
  const kidsByParent = listedForwardIndex(conversations);
  const pinned: Conversation[] = [];
  const rest: Conversation[] = [];
  const pinnedKids: Conversation[] = [];
  for (const parent of listed) {
    const kids = kidsByParent.get(parent.id) ?? [];
    if (parent.pinnedAt) {
      pinned.push(parent);
      pinnedKids.push(...kids);
      continue;
    }
    rest.push(parent, ...kids);
  }
  return { pinned, rest: [...pinnedKids, ...rest] };
}

function openForwardFromList(conversation: Conversation) {
  const parentID = conversation.forwardParentID;
  const sourceIDs = conversation.forwardSourceIDs ?? [];
  if (!parentID || sourceIDs.length === 0) return;
  // The row is already the open subthread. Another click would replay the lift.
  if (getForwardListFocus() === conversation.id && getForwardOpenParent() === parentID) return;
  requestForwardOpen(parentID, sourceIDs);
  if (getState().selectedID !== parentID) actions().selectConversation(parentID);
}

function forwardSenderFace(state: RowPeople, fromEmail: string): Person | null {
  const email = fromEmail.trim();
  if (!email) return null;
  const self = selfEmailSet(state.account, state.google?.email);
  if (self.has(email.toLowerCase()) && state.account) {
    return withAccountPhoto(personForEmail(state.people, email, accountPerson(state.account)) ?? accountPerson(state.account), state.account, state.google, state.people);
  }
  const known = personForEmail(state.people, email);
  if (known) return known;
  const name = email.split("@")[0] || email;
  return { name, email, initials: initialsFrom(name), color: "gray" };
}

function newestUnreadReactionAt(messages: Message[], lastMessageAt: string): number {
  let best = 0;
  const currentAt = Date.parse(lastMessageAt) || 0;
  for (const message of messages) {
    if (!message.reaction?.emoji) continue;
    const at = Date.parse(message.sentAt);
    if (!message.unread && !(at > currentAt)) continue;
    if (at > best) best = at;
  }
  return best;
}

function rowTime(lastMessageAt: string, reactionAt: number): string {
  if (!reactionAt || reactionAt <= Date.parse(lastMessageAt)) return lastMessageAt;
  return new Date(reactionAt).toISOString();
}

function forwardRowLabel(
  state: RowPeople,
  conversation: Conversation,
  messages: Message[],
  last: Message | undefined,
): { lead: string; to: string; preview: string } {
  const self = selfEmailSet(state.account);
  const fromEmail = (last?.from || conversation.lastFrom || "").trim();
  const fromKey = fromEmail.toLowerCase();
  const named = last
    ? bubbleName(last, personForEmail(state.people, fromEmail))
    : personForEmail(state.people, fromEmail)?.name || fromEmail.split("@")[0] || fromEmail;
  const lead = !fromEmail
    ? listSenderName(state, conversation, last)
    : self.has(fromKey)
      ? "You"
      : named.split(/\s+/)[0] || named;
  const to = conversation.participantEmails
    .filter((email) => !self.has(email.toLowerCase()) && email.toLowerCase() !== fromKey)
    .map((email) => personForEmail(state.people, email)?.name.split(/\s+/)[0] || email.split("@")[0])
    .filter(Boolean)
    .join(", ");
  const text = messages.length > 0 ? snippet(messages) : presentReactionPreview(conversation.preview ?? "");
  const esign = presentEsignList({
    subject: conversation.subject,
    preview: text,
    localTitle: conversation.localTitle,
    messages: messages.length > 0 ? messages : undefined,
    stored: conversation.esign,
  });
  return { lead, to, preview: esign?.preview ?? text };
}

function closeOpenForward(id: string): boolean {
  if (getForwardOpenParent() !== id) return false;
  requestForwardClose(id);
  return true;
}

/**
 * Paint the selection background on pointerdown, before React renders the
 * thread pane. The click that follows reconciles classes from state; this
 * only moves the is-selected wash so selection feels instant.
 */
function paintSelectionNow(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; currentTarget: HTMLElement }) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const el = event.currentTarget;
  const list = el.closest(".list-pane") ?? el.ownerDocument;
  for (const other of list.querySelectorAll(".conv-row.is-selected, .pin-cell.is-selected")) {
    if (other !== el) other.classList.remove("is-selected");
  }
  el.classList.add("is-selected");
}

function clickConversation(
  event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; currentTarget: HTMLElement },
  id: string,
) {
  if (consumeSplitDragClick()) return;
  if (event.shiftKey) event.currentTarget.ownerDocument.getSelection()?.removeAllRanges();
  const result = applyRowClick(event, id);
  if (result === "open" && !closeOpenForward(id)) actions().selectConversation(id);
  event.currentTarget.focus({ preventScroll: true });
}

function beginRowSplitDrag(
  event: ReactPointerEvent,
  state: RowPeople,
  conversation: Conversation,
  preview: string,
) {
  if (event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, input, .name-rename")) return;
  const sourceEl = event.currentTarget as HTMLElement;
  const rect = sourceEl.getBoundingClientRect();
  const self = selfEmailSet(state.account);
  beginSplitDrag(
    {
      conversationID: conversation.id,
      title: conversationTitle(conversation, state.people, self),
      snippet: preview,
      width: rect.width,
      height: rect.height,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      sourceEl,
    },
    event.nativeEvent,
  );
}

type EmptyActionKind = "compose" | "inbox" | "accounts" | "retry" | "reconnect" | "clearSearch";

function emptyHint(kind?: EmptyActionKind) {
  if (kind === "accounts") {
    return (
      <SurfaceHint
        label="Accounts"
        onClick={() => actions().openSettings("accounts")}
      />
    );
  }
  if (kind === "retry") {
    return (
      <SurfaceHint label="Retry" onClick={() => void actions().resync()} />
    );
  }
  if (kind === "reconnect") {
    return (
      <SurfaceHint label="Reconnect" onClick={() => void actions().connectGoogle()} />
    );
  }
  if (kind === "compose") {
    return (
      <SurfaceHint label="Compose" onClick={() => actions().beginCompose()} />
    );
  }
  if (kind === "clearSearch") {
    return (
      <SurfaceHint
        label="Clear"
        buttonProps={{ "data-clear-search": "" }}
        onClick={() => actions().setSearch("")}
      />
    );
  }
  if (kind === "inbox") {
    return (
      <SurfaceHint
        label="Inbox"
        onClick={() => actions().selectNav(defaultInboxNav(getAppPrefs().inboxSortMode))}
      />
    );
  }
  return null;
}

function refreshErrorTitle(authError: string | null | undefined): string {
  if (!authError) return "Couldn’t refresh mail";
  return authErrorCopy(authError).title;
}

function isAuthExpired(authError: string | null | undefined): boolean {
  const text = (authError ?? "").toLowerCase();
  return /sign in again|refresh token|invalid_grant|reconnect|auth(?:entication)? expired|token expired/.test(text);
}

function emptyView(
  state: Pick<
    AppState,
    | "nav"
    | "gmailLabels"
    | "search"
    | "remoteSearch"
    | "uiPreview"
    | "syncLabel"
    | "firstSync"
    | "authError"
    | "google"
    | "conversations"
  >,
  mode: InboxSortMode,
  preview: ListStatePreview,
): {
  title: string;
  detail?: string;
  tone: EmptyTone;
  art?: EmptyArtName;
  action?: EmptyActionKind;
} {
  const syncing = preview === "loading" || (state.google && !state.uiPreview && state.syncLabel && !state.authError);
  if (syncing) {
    const title = state.syncLabel || "Syncing mail";
    // The first pull of a new account is skeleton rows (the drawing and the label live in the thread pane and the
    // list header). A later refresh of an empty mailbox keeps the drawing.
    if (state.conversations.length === 0 && !state.firstSync) return { title, tone: "default", art: "syncing" };
    return { title, tone: "loading" };
  }
  if (preview === "error" || (state.google && !state.uiPreview && state.authError)) {
    return {
      title: refreshErrorTitle(state.authError),
      tone: "error",
      art: isAuthExpired(state.authError) ? "auth-expired" : "refresh-error",
      action: isAuthExpired(state.authError) ? "reconnect" : "retry",
    };
  }

  if (state.search.trim()) {
    const remote = state.remoteSearch?.query === state.search.trim() ? state.remoteSearch : null;
    if (remote?.loading) return { title: "Searching Gmail", tone: "loading" };
    if (remote?.error) {
      return { title: "Couldn’t search Gmail", detail: remote.error, tone: "error", art: "refresh-error", action: "clearSearch" };
    }
    return { title: "No matches", tone: "default", art: "no-matches", action: "clearSearch" };
  }

  const nav = resolveNav(state.nav, mode);
  if (nav.kind === "unread") return { title: "You’re caught up", tone: "default", art: "caught-up", action: "inbox" };
  if (nav.kind === "waiting") return { title: "Nothing waiting", tone: "default", art: "waiting", action: "inbox" };
  if (nav.kind === "todo") return { title: "Nothing to do", tone: "default", art: "caught-up", action: "inbox" };
  if (nav.kind === "snoozed") return { title: "Nothing snoozed", tone: "default", art: "snoozed", action: "inbox" };
  if (nav.kind === "scheduled") return { title: "Nothing scheduled", tone: "default", art: "scheduled", action: "inbox" };
  if (nav.kind === "all") return { title: "All Mail is empty", tone: "default", art: "inbox-empty", action: "compose" };
  if (nav.kind === "z8l") {
    if (nav.bucket === "imbox") {
      return {
        title: "Nothing waiting",
        detail: "The thread picks up when someone writes.",
        action: "compose",
        tone: "default",
        art: "inbox-empty",
      };
    }
    if (nav.bucket === "feed") return { title: "Feed is empty", tone: "default", art: "feed", action: "inbox" };
    return { title: "Paper Trail is empty", tone: "default", art: "paper-trail", action: "inbox" };
  }
  if (nav.kind === "tab") {
    if (nav.tab === "primary") {
      return {
        title: "Nothing waiting",
        detail: "The thread picks up when someone writes.",
        action: "compose",
        tone: "default",
        art: "inbox-empty",
      };
    }
    const name = nav.tab[0].toUpperCase() + nav.tab.slice(1);
    return { title: `${name} is empty`, tone: "default", art: "feed", action: "inbox" };
  }
  if (nav.kind === "label") {
    const name = state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "this label";
    return { title: `Nothing in ${name}`, tone: "default", art: "label-empty", action: "inbox" };
  }
  if (nav.mailbox === "drafts") return { title: "No drafts", action: "compose", tone: "default", art: "drafts" };
  if (nav.mailbox === "trash") return { title: "Trash is empty", tone: "default", art: "trash", action: "inbox" };
  if (nav.mailbox === "spam") return { title: "Spam is empty", tone: "default", art: "spam", action: "inbox" };
  if (nav.mailbox === "archive") return { title: "Archive is empty", tone: "default", art: "archive", action: "inbox" };
  const name = nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1);
  return {
    title: `${name} is empty`,
    action: nav.mailbox === "inbox" ? "compose" : "inbox",
    tone: "default",
    art: nav.mailbox === "inbox" ? "inbox-empty" : "archive",
  };
}
