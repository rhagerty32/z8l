import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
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
import { actions, listedConversations, userLabelsOn, type AppState } from "../store";
import type { Conversation, InboxSortMode, Person } from "../types";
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
import { pruneToVisible, useThreadMultiSelect } from "../threadMultiSelect";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { ContextMenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { Keycaps, ShortcutHint, ShortcutKeys } from "./ShortcutHint";
import { ConversationLabelMarks } from "./LabelTag";
import { openThreadPicker, type ThreadPickerKind } from "../threadPicker";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { EmptyState, type EmptyTone } from "./EmptyState";
import { ReviewBadge } from "./ReviewSurfaces";
import { listFocusAction } from "../listFocus";
import { rememberSurfaceFocus } from "../surfaceFocus";
import { beginSplitDrag, consumeSplitDragClick, setSplitListTarget, useSplitDrag } from "../threadSplitDrag";
import { splitSlotFor } from "../threadLayout";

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

  if (event.key === "Enter") {
    event.preventDefault();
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

export function ConversationList({ state, onSearch }: { state: AppState; onSearch: () => void }) {
  const prefs = useAppPrefs();
  const listState = useRef(listStatePreview()).current;
  const listed = listState === "off" ? listedConversations(state) : [];
  const multi = useThreadMultiSelect();
  const checkedIds = new Set(multi.ids);
  const pinned = listed.filter((c) => c.pinnedAt);
  const rest = listed.filter((c) => !c.pinnedAt);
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
  const rowFocusId = useRef<string | null>(null);
  const rowFocusEl = useRef<HTMLElement | null>(null);
  const listedIds = useRef<Set<string> | null>(null);
  const drag = useSplitDrag();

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
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && list.contains(next)) return;
      if (next instanceof HTMLElement && next !== document.body && next !== document.documentElement) {
        rowFocusId.current = null;
        rowFocusEl.current = null;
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

  const listedKey = listed.map((conversation) => conversation.id).join("\n");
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

  return (
    <section
      ref={listRef}
      className={drag.zone?.type === "eject" ? "list-pane is-eject-target" : "list-pane"}
    >
      <PanelResizeHandle panel="conversationList" edge="end" />
      <header className={multi.ids.length > 0 ? "list-header is-selecting" : "list-header"}>
        {multi.ids.length > 0 ? (
          <SelectionBar state={state} ids={multi.ids} />
        ) : (
          <>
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
          </>
        )}
      </header>
      <div className="list-scroll">
        {listed.length === 0 ? (
          vacant.tone === "loading" ? (
            <ListSkeleton label={vacant.detail || vacant.title} />
          ) : (
            <div className="empty">
              <EmptyState
                tone={vacant.tone}
                title={vacant.title}
                detail={vacant.detail}
                action={emptyAction(state, vacant.action)}
              />
            </div>
          )
        ) : (
          <>
            {pinned.length > 0 ? (
              <div className="pin-grid">
                {pinned.map((c) => (
                  <PinCell
                    key={c.id}
                    state={state}
                    conversation={c}
                    checked={checkedIds.has(c.id)}
                    renaming={renamingID === c.id}
                    onBeginRename={() => setRenamingID(c.id)}
                    onRenameEnd={() => setRenamingID(null)}
                    actionsOpen={menu?.id === c.id}
                    onMenu={(x, y, returnTo) => setMenu({ id: c.id, x, y, returnTo })}
                  />
                ))}
              </div>
            ) : null}
            {rest.map((c) => (
              <ConversationRow
                key={c.id}
                state={state}
                conversation={c}
                checked={checkedIds.has(c.id)}
                renaming={renamingID === c.id}
                actionsOpen={menu?.id === c.id}
                onBeginRename={() => setRenamingID(c.id)}
                onRenameEnd={() => setRenamingID(null)}
                onMenu={(x, y, returnTo) => setMenu({ id: c.id, x, y, returnTo })}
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
}

function openPickerFrom(kind: ThreadPickerKind, id: string, anchor: HTMLElement | null) {
  if (anchor && openThreadPicker(kind, id, anchor)) return;
  if (kind === "label") requestOpenLabel(id);
  else if (kind === "snooze") requestOpenRemind(id);
  else requestOpenMove(id);
}

function SelectionBar({ state, ids }: { state: AppState; ids: string[] }) {
  useShortcutBindings();
  const mailbox = state.conversations.find((conversation) => conversation.id === ids[0])?.mailbox;
  const archiveLabel = mailbox === "archive" ? "Restore" : mailbox === "spam" ? "Not spam" : "Archive";
  return (
    <div className="list-select-bar" role="toolbar" aria-label="Selection">
      <div className="list-select-top">
        <div className="list-select-count">{ids.length === 1 ? "1 selected" : `${ids.length} selected`}</div>
        <button
          className="list-select-clear"
          type="button"
          aria-label="Clear selection"
          onClick={() => clearRowSelection(state.selectedID)}
        >
          <ShortcutKeys binding={getBinding("clearRowSelection")} />
        </button>
      </div>
      <div className="list-select-actions">
        {mailbox !== "trash" ? (
          <button className="list-select-action" type="button" onClick={() => bulkArchive(ids)}>
            <ShortcutKeys binding={getBinding("archive")} />
            {archiveLabel}
          </button>
        ) : null}
        <button className="list-select-action" type="button" onClick={() => bulkMarkUnread(ids)}>
          <ShortcutKeys binding={getBinding("markUnread")} />
          Unread
        </button>
        <button className="list-select-action" type="button" onClick={() => bulkMarkRead(ids)}>
          <ShortcutKeys binding={getBinding("markRead")} />
          Read
        </button>
        <button
          className="list-select-action"
          type="button"
          onClick={(event) => openPickerFrom("label", ids.includes(state.selectedID ?? "") ? state.selectedID! : ids[0]!, event.currentTarget)}
        >
          <ShortcutKeys binding={getBinding("openLabel")} />
          Label
        </button>
        {mailbox !== "trash" && mailbox !== "spam" ? (
          <button
            className="list-select-action"
            type="button"
            onClick={(event) => openPickerFrom("snooze", ids.includes(state.selectedID ?? "") ? state.selectedID! : ids[0]!, event.currentTarget)}
          >
            <ShortcutKeys binding={getBinding("remindLater")} />
            Remind
          </button>
        ) : null}
        <button
          className="list-select-action"
          type="button"
          onClick={(event) => openPickerFrom("move", ids.includes(state.selectedID ?? "") ? state.selectedID! : ids[0]!, event.currentTarget)}
        >
          <ShortcutKeys binding={getBinding("moveToFolder")} />
          Move
        </button>
        {mailbox !== "trash" && mailbox !== "spam" ? (
          <button className="list-select-action" type="button" onClick={() => bulkSpam(ids)}>
            <ShortcutKeys binding={getBinding("spam")} />
            Spam
          </button>
        ) : null}
        <button className="list-select-action" type="button" onClick={() => bulkTrash(ids)}>
          <ShortcutKeys binding={getBinding("trash")} />
          Delete
        </button>
      </div>
    </div>
  );
}

function PinCell({
  state,
  conversation,
  checked,
  renaming,
  actionsOpen,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  checked: boolean;
  renaming: boolean;
  actionsOpen: boolean;
  onBeginRename: () => void;
  onRenameEnd: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  const drag = useSplitDrag();
  const source = drag.active && drag.conversationID === conversation.id;
  const slot = splitSlotFor(state.threadLayout, conversation.id);
  const splitOpen = Boolean(slot);
  const open = () => actions().selectConversation(conversation.id);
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
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, onOpen: open, onOpenMenu: onMenu })}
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
      <ConversationLabelMarks labels={userLabelsOn(conversation, state.gmailLabels)} size={9} />
      <OverflowMoreButton menuOpen={actionsOpen} className="pin-more" onOpenMenu={onMenu} />
    </div>
  );
}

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

function ConversationRow({
  state,
  conversation,
  checked,
  renaming,
  actionsOpen,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
  checked: boolean;
  renaming: boolean;
  actionsOpen: boolean;
  onBeginRename: () => void;
  onRenameEnd: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const self = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, self);
  const selected = state.selectedID === conversation.id;
  const drag = useSplitDrag();
  const source = drag.active && drag.conversationID === conversation.id;
  const slot = splitSlotFor(state.threadLayout, conversation.id);
  const splitOpen = Boolean(slot);
  const preview = snippet(state.messages[conversation.id] ?? []);
  const last = state.messages[conversation.id]?.at(-1);
  const outgoing = last ? last.from === state.account?.email : false;
  const open = () => actions().selectConversation(conversation.id);

  return (
    <div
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
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, onOpen: open, onOpenMenu: onMenu })}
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
        {slot ? (
          <span className="conv-split-slot" title={slot.label} aria-label={slot.label}>
            <SplitSlotIcon kind={slot.kind} index={slot.index} stack={slot.stack} />
          </span>
        ) : null}
        <ConversationLabelMarks labels={userLabelsOn(conversation, state.gmailLabels)} />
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
              <ConvDirMark outgoing={outgoing} />
            </span>
          </span>
          <OverflowMoreButton menuOpen={actionsOpen} className="conv-more" onOpenMenu={onMenu} />
        </span>
      </div>
      <div className="conv-snippet">{preview}</div>
    </div>
  );
}

function beginRowSplitDrag(
  event: ReactPointerEvent,
  state: AppState,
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

function ConvDirMark({ outgoing }: { outgoing: boolean }) {
  return (
    <span
      className={outgoing ? "conv-dir is-out" : "conv-dir is-in"}
      title={outgoing ? "You sent the last reply" : "Waiting for a response"}
      aria-label={outgoing ? "Sent" : "Waiting"}
    >
      <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
        {outgoing ? (
          <path
            d="M1.7 6.3 6.3 1.7M2.4 1.7h3.9V5.6"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path
            d="M6.3 1.7 1.7 6.3M5.6 6.3H1.7V2.4"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </span>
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

function listTitle(state: AppState, mode: InboxSortMode): string {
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

type EmptyActionKind = "compose" | "inbox" | "accounts" | "retry" | "clearSearch";

function emptyAction(state: AppState, kind?: EmptyActionKind) {
  if (kind === "accounts") {
    return (
      <button className="ghost-chip empty-connect" type="button" onClick={() => actions().openSettings("accounts")}>
        Open Accounts
        <ShortcutKeys binding={getBinding("openSettings")} />
      </button>
    );
  }
  if (kind === "retry") {
    return (
      <button
        className="ghost-chip empty-connect"
        type="button"
        onClick={() => void actions().resync()}
        disabled={Boolean(state.syncLabel)}
      >
        Retry
      </button>
    );
  }
  if (kind === "compose") {
    return (
      <button className="ghost-chip empty-connect" type="button" onClick={() => actions().beginCompose()}>
        New message
        <ShortcutKeys binding={getBinding("newMessage")} />
      </button>
    );
  }
  if (kind === "clearSearch") {
    return (
      <button className="ghost-chip empty-connect" type="button" data-clear-search="" onClick={() => actions().setSearch("")}>
        Clear search
        <ShortcutKeys binding={{ key: "escape" }} />
      </button>
    );
  }
  if (kind === "inbox") {
    const parts = goSequenceParts(getBinding("openGo"), "i");
    return (
      <button
        className="ghost-chip empty-connect"
        type="button"
        onClick={() => actions().selectNav(defaultInboxNav(getAppPrefs().inboxSortMode))}
      >
        Go to Inbox
        {parts.length > 0 ? <Keycaps parts={parts} /> : null}
      </button>
    );
  }
  return null;
}

function emptyView(
  state: AppState,
  mode: InboxSortMode,
  preview: ListStatePreview,
): {
  title: string;
  detail: string;
  tone: EmptyTone;
  action?: EmptyActionKind;
} {
  if (preview === "loading" || (state.dataMode === "real" && !state.uiPreview && state.syncLabel && !state.authError)) {
    return {
      title: "Syncing mail",
      detail: state.syncLabel || "Syncing mail",
      tone: "loading",
    };
  }
  if (preview === "error" || (state.dataMode === "real" && !state.uiPreview && state.authError)) {
    return {
      title: "Couldn’t refresh mail",
      detail: state.authError || "You’re offline. Mail couldn’t refresh.",
      tone: "error",
      action: "retry",
    };
  }
  if (state.dataMode === "real" && !state.uiPreview && !state.google) {
    return {
      title: "Connect Google",
      detail: "Sign in to load your mail.",
      tone: "default",
      action: "accounts",
    };
  }

  if (state.search.trim()) {
    return {
      title: "No matches",
      detail: `Nothing for “${state.search.trim()}”.`,
      tone: "default",
      action: "clearSearch",
    };
  }

  const nav = resolveNav(state.nav, mode);
  if (nav.kind === "unread") {
    return {
      title: "You’re caught up",
      detail: "Nothing unread.",
      tone: "default",
    };
  }
  if (nav.kind === "waiting") {
    return {
      title: "Nothing waiting",
      detail: "No one to follow up with.",
      tone: "default",
    };
  }
  if (nav.kind === "snoozed") {
    return {
      title: "Nothing snoozed",
      detail: "Reminders come back here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.kind === "scheduled") {
    return {
      title: "Nothing scheduled",
      detail: "Later sends wait here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.kind === "z8l") {
    if (nav.bucket === "imbox") {
      return {
        title: "Inbox is empty",
        detail: "New mail lands here.",
        action: "compose",
        tone: "default",
      };
    }
    if (nav.bucket === "feed") {
      return {
        title: "Feed is empty",
        detail: "Newsletters land here.",
        tone: "default",
        action: "inbox",
      };
    }
    return {
      title: "Paper Trail is empty",
      detail: "Receipts land here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.kind === "tab") {
    if (nav.tab === "primary") {
      return {
        title: "Inbox is empty",
        detail: "New mail lands here.",
        action: "compose",
        tone: "default",
      };
    }
    const name = nav.tab[0].toUpperCase() + nav.tab.slice(1);
    return {
      title: `${name} is empty`,
      detail: "Nothing in this tab.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.kind === "label") {
    const name = state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "this label";
    return {
      title: `Nothing in ${name}`,
      detail: "Labeled mail shows up here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.mailbox === "drafts") {
    return {
      title: "No drafts",
      detail: "Unsent mail stays here.",
      action: "compose",
      tone: "default",
    };
  }
  if (nav.mailbox === "trash") {
    return {
      title: "Trash is empty",
      detail: "Deleted mail lands here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.mailbox === "spam") {
    return {
      title: "Spam is empty",
      detail: "Junk mail lands here.",
      tone: "default",
      action: "inbox",
    };
  }
  if (nav.mailbox === "archive") {
    return {
      title: "Archive is empty",
      detail: "Archived mail stays here.",
      tone: "default",
      action: "inbox",
    };
  }
  const name = nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1);
  return {
    title: `${name} is empty`,
    detail: "Nothing in this mailbox.",
    action: nav.mailbox === "inbox" ? "compose" : "inbox",
    tone: "default",
  };
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div className="list-skeleton" role="status" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: 8 }, (_, index) => (
        <div className="list-skeleton-row" key={index} aria-hidden>
          <span className="list-skeleton-line is-title" />
          <span className="list-skeleton-line is-meta" />
        </div>
      ))}
    </div>
  );
}
