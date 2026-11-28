import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { getAppPrefs, useAppPrefs } from "../appPrefs";
import {
  accountPerson,
  conversationTitle,
  messageTime,
  personForEmail,
  relativeListTime,
  snippet,
} from "../format";
import { Icon, SplitSlotIcon } from "../icons";
import { eventMatchesShortcut, formatShortcutLabel, getBinding, useShortcutBindings } from "../shortcuts";
import { goSequenceParts } from "../goTo";
import { defaultInboxNav, resolveNav, z8lBucketLabel } from "../inboxSort";
import { actions, listedConversations, useAppPick, useListInputsVersion, userLabelsOn, type AppState } from "../store";
import { labelSwatch } from "../labelStorage";
import type { Conversation, GmailLabel, InboxSortMode, Message, Person } from "../types";
import { PinnedAvatarCluster } from "./Avatar";
import { contextMenuSeed, contextPreview, listStatePreview, pickerPreview, renamePreview, type ListStatePreview } from "../uiPreview";
import { registerListConversationMenu, requestOpenLabel, requestOpenMove, requestOpenRemind } from "../conversationActions";
import {
  bulkArchive,
  bulkMarkRead,
  bulkMarkUnread,
  bulkSpam,
  bulkTrash,
  clearRowSelection,
} from "../threadBulk";
import { pruneToVisible, registerListViewport, useThreadMultiSelect } from "../threadMultiSelect";
import {
  CONV_ROW_HEIGHT,
  LIST_OVERSCAN_ROWS,
  indexById,
  renderedIndexes,
  revealScrollTop,
  rowWindow,
  rowsHeight,
  type RowWindow,
} from "../listLayout";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { ContextMenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutHint, ShortcutKeys } from "./ShortcutHint";
import { ConversationLabelMarks } from "./LabelTag";
import { openThreadPicker, type ThreadPickerKind } from "../threadPicker";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { EmptyState, ListSkeleton, SurfaceHint, type EmptyTone } from "./EmptyState";
import { ReviewBadge } from "./ReviewSurfaces";
import { listFocusAction } from "../listFocus";
import { focusReadingAfterThreadChange, rememberSurfaceFocus } from "../surfaceFocus";
import { beginSplitDrag, consumeSplitDragClick, setSplitListTarget, useSplitDrag } from "../threadSplitDrag";
import { isMultiLayout, splitSlotFor } from "../threadLayout";

type Menu = {
  id: string;
  x: number;
  y: number;
  returnTo: HTMLElement | null;
  seeded?: boolean;
  submenu?: string | null;
};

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
  if (event.key === "F10" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) return true;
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
    renaming: boolean;
    onOpen: () => void;
    onOpenMenu: (x: number, y: number, returnTo: HTMLElement) => void;
  },
) {
  if (opts.renaming || event.nativeEvent.isComposing || event.key === "Process") return;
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
    actions().selectRelative(event.key === "ArrowDown" ? 1 : -1);
  }
}

const LIST_KEYS = [
  "conversations",
  "messages",
  "people",
  "gmailLabels",
  "account",
  "google",
  "nav",
  "search",
  "selectedID",
  "threadLayout",
  "dataMode",
  "uiPreview",
  "syncLabel",
  "authError",
] as const;

/** What a row needs to name people. Changes only when the roster or the account does. */
type RowPeople = Pick<AppState, "account" | "google" | "people">;

export const ConversationList = memo(function ConversationList({ onSearch }: { onSearch: () => void }) {
  const state = useAppPick(LIST_KEYS);
  useListInputsVersion();
  const prefs = useAppPrefs();
  const listState = useRef(listStatePreview()).current;
  // `listedConversations` remembers its answer per input set, so this is a lookup unless something changed.
  const listed = listState === "off" ? listedConversations(state) : NO_CONVERSATIONS;
  const multi = useThreadMultiSelect();
  const checkedIds = useMemo(() => new Set(multi.ids), [multi.ids]);
  const pinned = useMemo(() => listed.filter((c) => c.pinnedAt), [listed]);
  const rest = useMemo(() => listed.filter((c) => !c.pinnedAt), [listed]);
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
  const title = listTitle(state, prefs.inboxSortMode);
  const searchQuery = state.search.trim();
  const vacant = emptyView(state, prefs.inboxSortMode, listState);
  const [menu, setMenu] = useState<Menu | null>(null);
  const previewSeed = useRef(contextPreview()).current;
  const menuSeed = useRef(contextMenuSeed(previewSeed)).current;
  const renameSeed = useRef(renamePreview()).current;
  const [renamingID, setRenamingID] = useState<string | null>(null);
  const searchShortcut = formatShortcutLabel(getBinding("focusSearch"));
  const composeShortcut = formatShortcutLabel(getBinding("newMessage"));
  const listRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowFocusId = useRef<string | null>(null);
  const rowFocusEl = useRef<HTMLElement | null>(null);
  const listedIds = useRef<Set<string> | null>(null);
  const drag = useSplitDrag();
  const minute = useMinuteTick();

  // Virtual window over the unpinned rows.
  const [win, setWin] = useState<RowWindow>({ start: 0, end: LIST_OVERSCAN_ROWS * 4 });
  const [focusKeepId, setFocusKeepId] = useState<string | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);
  const geometry = useRef({ offset: 0, viewport: 0 });
  const restCount = useRef(rest.length);
  restCount.current = rest.length;

  const measureWindow = useCallback(() => {
    const scroller = scrollRef.current;
    const rows = rowsRef.current;
    if (!scroller) return;
    const rowsTop = rows ? rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0;
    geometry.current = { offset: rowsTop, viewport: scroller.clientHeight };
    const next = rowWindow({
      scrollTop: scroller.scrollTop,
      viewportHeight: scroller.clientHeight,
      offset: rowsTop,
      rowHeight: CONV_ROW_HEIGHT,
      count: restCount.current,
    });
    setWin((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
  }, []);

  useLayoutEffect(() => {
    measureWindow();
  }, [measureWindow, rest.length, pinned.length, listed.length === 0]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.addEventListener("scroll", measureWindow, { passive: true });
    const observer = new ResizeObserver(measureWindow);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measureWindow);
      observer.disconnect();
    };
  }, [measureWindow]);

  useEffect(() => {
    registerListViewport({
      reveal(id) {
        const scroller = scrollRef.current;
        const index = restIndex.get(id);
        if (!scroller || index === undefined) return;
        const target = revealScrollTop({
          index,
          rowHeight: CONV_ROW_HEIGHT,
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

  const keepAlive = [
    state.selectedID,
    focusKeepId,
    revealId,
    menu?.id,
    renamingID,
  ].map((id) => (id ? restIndex.get(id) : undefined));
  const shown = renderedIndexes(win, keepAlive, rest.length);

  const onMenu = useCallback(
    (id: string, x: number, y: number, returnTo: HTMLElement) => setMenu({ id, x, y, returnTo }),
    [],
  );
  const onBeginRename = useCallback((id: string) => setRenamingID(id), []);
  const onRenameEnd = useCallback(() => setRenamingID(null), []);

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
    if (id) setRenamingID(id);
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

  const rowCommon = {
    people: rowPeople,
    labels: state.gmailLabels,
    onMenu,
    onBeginRename,
    onRenameEnd,
    minute,
  };

  return (
    <section
      ref={listRef}
      className={drag.zone?.type === "eject" ? "list-pane is-eject-target" : "list-pane"}
    >
      <PanelResizeHandle panel="conversationList" edge="end" />
      <header className="list-header">
        <div className="list-title-block">
          <div className="list-title">{searchQuery ? "Search" : title}</div>
          {searchQuery ? <div className="list-search-query">{searchQuery}</div> : null}
          {listed.length > 0 ? <div className="list-count">{listed.length}</div> : null}
        </div>
        <div className="list-header-actions">
          {searchQuery ? (
            <button
              className="icon-btn list-header-btn"
              type="button"
              aria-label="Clear search"
              data-clear-search=""
              title="Clear search (⎋)"
              onClick={() => actions().setSearch("")}
            >
              <Icon name="close" />
            </button>
          ) : null}
          <button
            className="icon-btn list-header-btn"
            type="button"
            title={searchShortcut ? `Search (${searchShortcut})` : "Search"}
            aria-label="Search"
            onClick={onSearch}
          >
            <Icon name="search" />
          </button>
          <button
            className="icon-btn list-header-btn"
            type="button"
            title={composeShortcut ? `New message (${composeShortcut})` : "New message"}
            aria-label="New message"
            onClick={() => actions().beginCompose()}
          >
            <Icon name="compose" />
          </button>
        </div>
      </header>
      {multi.ids.length > 0 ? <SelectionBar ids={multi.ids} /> : null}
      <div className="list-scroll" ref={scrollRef}>
        {listed.length === 0 ? (
          vacant.tone === "loading" ? (
            <ListSkeleton label={vacant.title} />
          ) : (
            <EmptyState tone={vacant.tone} title={vacant.title} hint={emptyHint(vacant.action)} />
          )
        ) : (
          <>
            {pinned.length > 0 ? (
              <div className="pin-grid">
                {pinned.map((c) => (
                  <PinCell
                    key={c.id}
                    conversation={c}
                    selected={state.selectedID === c.id}
                    slot={slots.get(c.id) ?? null}
                    checked={checkedIds.has(c.id)}
                    renaming={renamingID === c.id}
                    actionsOpen={menu?.id === c.id}
                    {...rowCommon}
                  />
                ))}
              </div>
            ) : null}
            <div
              ref={rowsRef}
              className="list-rows"
              style={{ height: rowsHeight(rest.length, CONV_ROW_HEIGHT), "--conv-row-height": `${CONV_ROW_HEIGHT}px` } as CSSProperties}
            >
              {shown.map((index) => {
                const c = rest[index]!;
                return (
                  <ConversationRow
                    key={c.id}
                    conversation={c}
                    messages={state.messages[c.id] ?? NO_MESSAGES}
                    top={index * CONV_ROW_HEIGHT}
                    selected={state.selectedID === c.id}
                    slot={slots.get(c.id) ?? null}
                    checked={checkedIds.has(c.id)}
                    renaming={renamingID === c.id}
                    actionsOpen={menu?.id === c.id}
                    {...rowCommon}
                  />
                );
              })}
            </div>
          </>
        )}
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
                onRename={() => setRenamingID(menu.id)}
                onOpenPicker={(kind) => openPickerFrom(kind, conversation.id, menu.returnTo)}
              />
            </ContextMenu>
          );
        })()
      ) : null}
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
  const barRef = useRef<HTMLDivElement>(null);
  const mailbox = state.conversations.find((conversation) => conversation.id === ids[0])?.mailbox;
  const archiveLabel = mailbox === "archive" ? "Restore" : mailbox === "spam" ? "Not spam" : "Archive";
  const anchor = ids.includes(state.selectedID ?? "") ? state.selectedID! : ids[0]!;
  const canLeave = mailbox !== "trash" && mailbox !== "spam";

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const place = () => {
      const list = document.querySelector(".list-pane");
      if (!list) return;
      const listRect = list.getBoundingClientRect();
      const composer = document.querySelector(".composer-wrap, .compose-new");
      const height = bar.offsetHeight || 36;
      const gap = 10;
      const composerTop = composer ? composer.getBoundingClientRect().top : window.innerHeight - 16;
      const minTop = listRect.top + 8;
      const maxTop = Math.min(listRect.bottom, window.innerHeight) - height - 12;
      let top = composerTop - gap - height;
      if (top > maxTop) top = maxTop;
      if (top < minTop) top = minTop;
      const left = listRect.left + 10;
      bar.style.left = `${Math.round(left)}px`;
      bar.style.top = `${Math.round(top)}px`;
      bar.style.maxWidth = `${Math.max(240, Math.round(window.innerWidth - left - 16))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(document.documentElement);
    const list = document.querySelector(".list-pane");
    const thread = document.querySelector(".thread-pane");
    if (list) observer.observe(list);
    if (thread) observer.observe(thread);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [ids.length, mailbox]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div ref={barRef} className="list-select-bar" role="toolbar" aria-label="Selection">
      <span className="list-select-count">{ids.length === 1 ? "1 selected" : `${ids.length} selected`}</span>
      <div className="list-select-actions">
        {mailbox !== "trash" ? (
          <SelectAction label={archiveLabel} binding="archive" onClick={() => bulkArchive(ids)} />
        ) : null}
        <SelectAction label="Unread" binding="markUnread" onClick={() => bulkMarkUnread(ids)} />
        <SelectAction label="Read" binding="markRead" onClick={() => bulkMarkRead(ids)} />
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
        <SelectAction label="Delete" binding="trash" onClick={() => bulkTrash(ids)} />
      </div>
      <button
        className="list-select-clear"
        type="button"
        aria-label="Clear selection"
        onClick={() => clearRowSelection(state.selectedID)}
      >
        <ShortcutKeys binding={getBinding("clearRowSelection")} />
      </button>
    </div>,
    document.body,
  );
}

function SelectAction({
  label,
  binding,
  onClick,
}: {
  label: string;
  binding: Parameters<typeof getBinding>[0];
  onClick: (event: { currentTarget: HTMLButtonElement }) => void;
}) {
  return (
    <button className="list-select-action" type="button" aria-label={label} onClick={onClick}>
      <ShortcutKeys binding={getBinding(binding)} />
      <span className="list-select-name">{label}</span>
    </button>
  );
}

type RowProps = {
  conversation: Conversation;
  people: RowPeople;
  labels: GmailLabel[];
  selected: boolean;
  slot: RowSlot | null;
  checked: boolean;
  renaming: boolean;
  actionsOpen: boolean;
  onBeginRename: (id: string) => void;
  onRenameEnd: () => void;
  /** Changes once a minute so relative times ("2m", "Yesterday") refresh on rows that are otherwise memoized. */
  minute: number;
  onMenu: (id: string, x: number, y: number, returnTo: HTMLElement) => void;
};

const PinCell = memo(function PinCell({
  conversation,
  people: state,
  labels,
  selected,
  slot,
  checked,
  renaming,
  actionsOpen,
  onBeginRename: beginRename,
  onRenameEnd,
  onMenu: openMenu,
}: RowProps) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const drag = useSplitDrag();
  const source = drag.active && drag.conversationID === conversation.id;
  const splitOpen = Boolean(slot);
  const onBeginRename = () => beginRename(conversation.id);
  const onMenu = (x: number, y: number, returnTo: HTMLElement) => openMenu(conversation.id, x, y, returnTo);
  const open = () => actions().selectConversation(conversation.id);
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
      ]
        .filter(Boolean)
        .join(" ")}
      data-conversation-id={conversation.id}
      role="button"
      tabIndex={0}
      aria-selected={checked}
      onPointerDown={(event) => beginRowSplitDrag(event, state, conversation, renaming, "")}
      onClick={() => {
        if (renaming || consumeSplitDragClick()) return;
        open();
      }}
      onDoubleClick={() => onBeginRename()}
      onContextMenu={(e) => {
        e.preventDefault();
        const opener = contextMenuReturnTarget(e.currentTarget);
        if (opener) onMenu(e.clientX, e.clientY, opener);
      }}
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, onOpen: openFromKeys, onOpenMenu: onMenu })}
    >
      <span className={conversation.unread ? "pin-dot" : "pin-dot is-off"} />
      {slot ? (
        <span className="pin-split-slot" title={slot.label} aria-label={slot.label}>
          <SplitSlotIcon kind={slot.kind} index={slot.index} stack={slot.stack} size={13} />
        </span>
      ) : null}
      <PinnedAvatarCluster people={pinPeopleFor(state, conversation)} diameter={46} />
      <span className="pin-title">
        {conversation.forkParentID ? <Icon name="fork" size={11} /> : null}
        {renaming ? (
          <RenameField conversation={conversation} displayTitle={title} onDone={onRenameEnd} />
        ) : (
          title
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
  useShortcutBindings();
  const menuBinding = getBinding("openConversationMenu");
  const menuHint = formatShortcutLabel(menuBinding);
  return (
    <ShortcutHint label="Conversation actions" binding={menuBinding} placement="bottom">
      <button
        className={menuOpen ? `${className} is-on` : className}
        type="button"
        data-row-action="more"
        title={menuHint ? `Conversation actions (${menuHint})` : "Conversation actions"}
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
    </ShortcutHint>
  );
}

/** One list row. Memoized: it re-renders only when its own conversation, messages, flags or the roster change. */
const ConversationRow = memo(function ConversationRow({
  conversation,
  messages,
  top,
  people: state,
  labels,
  selected,
  slot,
  checked,
  renaming,
  actionsOpen,
  onBeginRename: beginRename,
  onRenameEnd,
  onMenu: openMenu,
}: RowProps & { messages: Message[]; top: number }) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const drag = useSplitDrag();
  const source = drag.active && drag.conversationID === conversation.id;
  const splitOpen = Boolean(slot);
  const onBeginRename = () => beginRename(conversation.id);
  const onMenu = (x: number, y: number, returnTo: HTMLElement) => openMenu(conversation.id, x, y, returnTo);
  const preview = snippet(messages);
  const last = messages.at(-1);
  const sender = listSenderName(state, conversation);
  const subject = (conversation.localTitle?.trim() || conversation.subject.trim());
  const attachCount = messages.reduce((count, message) => count + message.attachments.length, 0);
  const messageCount = messages.length;
  const rowLabels = userLabelsOn(conversation, labels);
  const open = () => actions().selectConversation(conversation.id);
  const openFromKeys = () => {
    open();
    focusReadingAfterThreadChange();
  };

  return (
    <div
      style={{ top }}
      className={[
        "conv-row",
        selected || splitOpen ? "is-selected" : "",
        checked ? "is-checked" : "",
        splitOpen ? "is-split" : "",
        source ? "is-split-source" : "",
        conversation.unread ? "is-unread" : "",
        actionsOpen ? "is-actions-open" : "",
      ].join(" ")}
      data-conversation-id={conversation.id}
      role="button"
      tabIndex={0}
      aria-selected={checked}
      onPointerDown={(event) => beginRowSplitDrag(event, state, conversation, renaming, preview)}
      onClick={() => {
        if (renaming || consumeSplitDragClick()) return;
        open();
      }}
      onDoubleClick={() => onBeginRename()}
      onContextMenu={(e) => {
        e.preventDefault();
        const opener = contextMenuReturnTarget(e.currentTarget);
        if (opener) onMenu(e.clientX, e.clientY, opener);
      }}
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, onOpen: openFromKeys, onOpenMenu: onMenu })}
    >
      {conversation.unread ? <span className="unread-dot" /> : <span className="unread-dot is-off" />}
      <div className="conv-copy">
        {renaming ? (
          <RenameField conversation={conversation} displayTitle={title} onDone={onRenameEnd} />
        ) : (
          <>
            <div className="conv-top">
              {conversation.forkParentID ? (
                <span className="conv-fork" title="Split from another thread">
                  <Icon name="fork" size={12} />
                </span>
              ) : null}
              <span className="conv-sender">{sender}</span>
              {slot ? (
                <span className="conv-split-slot" title={slot.label} aria-label={slot.label}>
                  <SplitSlotIcon kind={slot.kind} index={slot.index} stack={slot.stack} />
                </span>
              ) : null}
            </div>
            {subject || preview ? (
              <div className="conv-detail">
                {subject ? <span className="conv-title">{subject}</span> : null}
                {subject && preview ? <span className="conv-dot" aria-hidden="true">·</span> : null}
                {preview ? <span className="conv-snippet">{preview}</span> : null}
              </div>
            ) : null}
          </>
        )}
      </div>
      <div className="conv-rail">
        <ListLabelChips labels={rowLabels} />
        {attachCount > 0 ? (
          <span
            className="conv-count"
            title={`${attachCount} ${attachCount === 1 ? "attachment" : "attachments"}`}
            aria-label={`${attachCount} ${attachCount === 1 ? "attachment" : "attachments"}`}
          >
            <Icon name="paperclip" size={11} />
            {attachCount}
          </span>
        ) : null}
        {messageCount > 1 ? (
          <span className="conv-count" title={`${messageCount} messages`} aria-label={`${messageCount} messages`}>
            {messageCount}
          </span>
        ) : null}
        <span className="conv-top-end">
          <span className="conv-top-meta">
            <span
              className={last?.scheduledAt || last?.isDraft ? "conv-time is-scheduled" : "conv-time"}
              title={
                last?.scheduledAt
                  ? `Scheduled to send ${new Date(last.scheduledAt).toLocaleString()}`
                  : last?.isDraft
                    ? "Scheduled · not sent yet"
                    : undefined
              }
            >
              {last ? <ReviewBadge messageId={last.id} /> : null}
              {last?.scheduledAt ? (
                <>
                  <Icon name="snooze" size={11} />
                  {messageTime(last.scheduledAt)}
                </>
              ) : last?.isDraft ? (
                <>
                  <Icon name="snooze" size={11} />
                  Scheduled
                </>
              ) : (
                relativeListTime(conversation.lastMessageAt)
              )}
            </span>
          </span>
          <OverflowMoreButton menuOpen={actionsOpen} className="conv-more" onOpenMenu={onMenu} />
        </span>
      </div>
    </div>
  );
});

function listSenderName(state: RowPeople, conversation: Conversation): string {
  const people = pinPeopleFor(state, conversation);
  if (people.length === 0) return "You";
  const first = (person: Person) => person.name.split(/\s+/)[0] || person.name;
  if (people.length === 1) return people[0].name;
  if (people.length === 2) return `${first(people[0])}, ${first(people[1])}`;
  return `${first(people[0])}, ${first(people[1])} +${people.length - 2}`;
}

function ListLabelChips({ labels }: { labels: GmailLabel[] }) {
  if (labels.length === 0) return null;
  const shown = labels.slice(0, 2);
  const extra = labels.length - shown.length;
  return (
    <span className="conv-labels" aria-label={labels.map((label) => label.name).join(", ")}>
      {shown.map((label) => (
        <span key={label.id} className="conv-label" title={label.name}>
          <span className="conv-label-dot" style={{ background: labelSwatch(label) }} />
          <span className="conv-label-name">{label.name}</span>
        </span>
      ))}
      {extra > 0 ? <span className="conv-count">+{extra}</span> : null}
    </span>
  );
}

function beginRowSplitDrag(
  event: ReactPointerEvent,
  state: RowPeople,
  conversation: Conversation,
  renaming: boolean,
  preview: string,
) {
  if (renaming || event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, input, .name-rename")) return;
  const rect = event.currentTarget.getBoundingClientRect();
  const self = new Set(state.account ? [state.account.email] : []);
  beginSplitDrag(
    {
      conversationID: conversation.id,
      title: conversationTitle(conversation, state.people, self),
      snippet: preview,
      width: rect.width,
      height: rect.height,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    },
    event.nativeEvent,
  );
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
  const settled = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (mode: "commit" | "cancel") => {
    if (settled.current) return;
    settled.current = true;
    const row = ref.current?.closest<HTMLElement>(".conv-row, .pin-cell") ?? null;
    if (mode === "commit") actions().renameConversation(conversation.id, draft);
    onDone();
    restoreContextMenuFocus(row);
  };
  return (
    <span
      className="conv-rename-well"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input
        ref={ref}
        className="name-rename conv-rename"
        value={draft}
        aria-label="Rename conversation"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (settled.current) return;
          settled.current = true;
          actions().renameConversation(conversation.id, draft);
          onDone();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.key === "Process") return;
          if (e.key === "Enter") {
            e.preventDefault();
            finish("commit");
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish("cancel");
          }
        }}
      />
    </span>
  );
}

function listTitle(state: Pick<AppState, "nav" | "gmailLabels">, mode: InboxSortMode): string {
  const nav = resolveNav(state.nav, mode);
  if (nav.kind === "unread") return "Unread";
  if (nav.kind === "waiting") return "Waiting";
  if (nav.kind === "snoozed") return "Snoozed";
  if (nav.kind === "scheduled") return "Scheduled";
  if (nav.kind === "z8l") return z8lBucketLabel(nav.bucket);
  if (nav.kind === "tab") return nav.tab[0].toUpperCase() + nav.tab.slice(1);
  if (nav.kind === "label") {
    return state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "Label";
  }
  return nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1);
}

function pinPeopleFor(state: RowPeople, conversation: Conversation): Person[] {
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

type EmptyActionKind = "compose" | "inbox" | "accounts" | "retry" | "clearSearch";

function emptyHint(kind?: EmptyActionKind) {
  if (kind === "accounts") {
    return (
      <SurfaceHint
        label="Accounts"
        binding={getBinding("openSettings")}
        onClick={() => actions().openSettings("accounts")}
      />
    );
  }
  if (kind === "retry") {
    return (
      <SurfaceHint label="Retry" binding={getBinding("refresh")} onClick={() => void actions().resync()} />
    );
  }
  if (kind === "compose") {
    return (
      <SurfaceHint label="Compose" binding={getBinding("newMessage")} onClick={() => actions().beginCompose()} />
    );
  }
  if (kind === "clearSearch") {
    return (
      <SurfaceHint
        label="Clear"
        binding={{ key: "escape" }}
        buttonProps={{ "data-clear-search": "" }}
        onClick={() => actions().setSearch("")}
      />
    );
  }
  if (kind === "inbox") {
    return (
      <SurfaceHint
        label="Inbox"
        parts={goSequenceParts(getBinding("openGo"), "i")}
        onClick={() => actions().selectNav(defaultInboxNav(getAppPrefs().inboxSortMode))}
      />
    );
  }
  return null;
}

function refreshErrorTitle(authError: string | null | undefined): string {
  const reason = authError?.replace(/\s+/g, " ").trim() ?? "";
  if (!reason || reason.length > 64) return "Couldn’t refresh mail";
  return reason;
}

function emptyView(
  state: Pick<AppState, "nav" | "gmailLabels" | "search" | "dataMode" | "uiPreview" | "syncLabel" | "authError" | "google">,
  mode: InboxSortMode,
  preview: ListStatePreview,
): {
  title: string;
  tone: EmptyTone;
  action?: EmptyActionKind;
} {
  if (preview === "loading" || (state.dataMode === "real" && !state.uiPreview && state.syncLabel && !state.authError)) {
    return { title: state.syncLabel || "Syncing mail", tone: "loading" };
  }
  if (preview === "error" || (state.dataMode === "real" && !state.uiPreview && state.authError)) {
    return { title: refreshErrorTitle(state.authError), tone: "error", action: "retry" };
  }
  if (state.dataMode === "real" && !state.uiPreview && !state.google) {
    return { title: "Connect Google", tone: "default", action: "accounts" };
  }

  if (state.search.trim()) {
    return { title: "No matches", tone: "default", action: "clearSearch" };
  }

  const nav = resolveNav(state.nav, mode);
  if (nav.kind === "unread") return { title: "You’re caught up", tone: "default", action: "inbox" };
  if (nav.kind === "waiting") return { title: "Nothing waiting", tone: "default", action: "inbox" };
  if (nav.kind === "snoozed") return { title: "Nothing snoozed", tone: "default", action: "inbox" };
  if (nav.kind === "scheduled") return { title: "Nothing scheduled", tone: "default", action: "inbox" };
  if (nav.kind === "z8l") {
    if (nav.bucket === "imbox") return { title: "Inbox is empty", action: "compose", tone: "default" };
    if (nav.bucket === "feed") return { title: "Feed is empty", tone: "default", action: "inbox" };
    return { title: "Paper Trail is empty", tone: "default", action: "inbox" };
  }
  if (nav.kind === "tab") {
    if (nav.tab === "primary") return { title: "Inbox is empty", action: "compose", tone: "default" };
    const name = nav.tab[0].toUpperCase() + nav.tab.slice(1);
    return { title: `${name} is empty`, tone: "default", action: "inbox" };
  }
  if (nav.kind === "label") {
    const name = state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "this label";
    return { title: `Nothing in ${name}`, tone: "default", action: "inbox" };
  }
  if (nav.mailbox === "drafts") return { title: "No drafts", action: "compose", tone: "default" };
  if (nav.mailbox === "trash") return { title: "Trash is empty", tone: "default", action: "inbox" };
  if (nav.mailbox === "spam") return { title: "Spam is empty", tone: "default", action: "inbox" };
  if (nav.mailbox === "archive") return { title: "Archive is empty", tone: "default", action: "inbox" };
  const name = nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1);
  return {
    title: `${name} is empty`,
    action: nav.mailbox === "inbox" ? "compose" : "inbox",
    tone: "default",
  };
}
