import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useAppPrefs } from "../appPrefs";
import {
  accountPerson,
  conversationTitle,
  messageTime,
  personForEmail,
  relativeListTime,
  snippet,
} from "../format";
import { Icon, SplitSlotIcon } from "../icons";
import { stepPersonItem } from "../personPopoverNav";
import { eventMatchesShortcut, formatShortcutLabel, getBinding, useShortcutBindings } from "../shortcuts";
import { resolveNav, z8lBucketLabel } from "../inboxSort";
import { actions, conversationWaitingStatus, listedConversations, userLabelsOn, type AppState } from "../store";
import type { Conversation, InboxSortMode, Person } from "../types";
import { PinnedAvatarCluster } from "./Avatar";
import { contextMenuSeed, contextPreview, renamePreview } from "../uiPreview";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { ContextMenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutHint } from "./ShortcutHint";
import { ConversationLabelMarks } from "./LabelTag";
import { SnoozePopover } from "./SnoozePopover";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { WaitingDismissControl } from "./WaitingDismissControl";
import { EmptyState, type EmptyTone } from "./EmptyState";
import { beginSplitDrag, consumeSplitDragClick, setSplitListTarget, useSplitDrag } from "../threadSplitDrag";
import { splitSlotFor } from "../threadLayout";

type Menu = {
  id: string;
  x: number;
  y: number;
  returnTo: HTMLElement | null;
  seeded?: boolean;
};

type OpenConversationMenu = (id: string, row: HTMLElement) => void;

let openConversationMenuImpl: OpenConversationMenu | null = null;

/** Focused list row, otherwise the selected thread’s row. */
export function conversationActionsTarget(selectedId?: string | null): { id: string; row: HTMLElement } | null {
  const active = document.activeElement;
  const focused = active instanceof HTMLElement ? active.closest<HTMLElement>(".conv-row, .pin-cell") : null;
  if (focused) {
    const id = focused.getAttribute("data-conversation-id");
    if (id) return { id, row: focused };
  }
  if (!selectedId) return null;
  const row = document.querySelector<HTMLElement>(
    `.conv-row[data-conversation-id="${CSS.escape(selectedId)}"], .pin-cell[data-conversation-id="${CSS.escape(selectedId)}"]`,
  );
  if (!row) return null;
  return { id: selectedId, row };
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

/** Open ConversationActionsMenu for the focused row, or the selected thread. */
export function requestOpenConversationActions(selectedId?: string | null): boolean {
  if (document.querySelector("[data-z8l-menu]")) return false;
  const target = conversationActionsTarget(selectedId);
  if (!target || !openConversationMenuImpl) return false;
  openConversationMenuImpl(target.id, target.row);
  return true;
}

function isConversationMenuKey(event: ReactKeyboardEvent): boolean {
  if (event.repeat || event.nativeEvent.isComposing || event.key === "Process") return false;
  if (event.key === "ContextMenu") return true;
  if (event.key === "F10" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) return true;
  return eventMatchesShortcut(event, "openConversationMenu");
}

function rowActionButtons(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("button")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

function handleRowActionKeys(
  event: ReactKeyboardEvent,
  rowEl: HTMLElement | null,
  snoozeOpen: boolean,
) {
  if (event.nativeEvent.isComposing || event.key === "Process") return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const strip = target?.closest<HTMLElement>(".conv-hover-actions") ?? null;
  const chips = rowActionButtons(strip);
  const active = target ? chips.indexOf(target) : -1;

  if (event.key === "Escape") {
    if (snoozeOpen) return;
    event.preventDefault();
    event.stopPropagation();
    rowEl?.focus({ preventScroll: true });
    return;
  }

  if (active < 0) return;
  if (
    event.key === "ArrowDown" ||
    event.key === "ArrowUp" ||
    event.key === "ArrowRight" ||
    event.key === "ArrowLeft" ||
    event.key === "Home" ||
    event.key === "End"
  ) {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "ArrowLeft" && active === 0) {
      rowEl?.focus({ preventScroll: true });
      return;
    }
    chips[stepPersonItem(chips.length, active, event.key)]?.focus({ preventScroll: true });
  }
}

function handleRowChromeKeys(
  event: ReactKeyboardEvent<HTMLElement>,
  opts: {
    renaming: boolean;
    snoozeOpen: boolean;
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

  if (target?.closest(".conv-hover-actions")) {
    handleRowActionKeys(event, row, opts.snoozeOpen);
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    opts.onOpen();
    return;
  }

  if (event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey)) {
    const first = rowActionButtons(row.querySelector(".conv-hover-actions"))[0];
    if (!first) return;
    event.preventDefault();
    first.focus({ preventScroll: true });
    return;
  }

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    actions().selectRelative(event.key === "ArrowDown" ? 1 : -1);
  }
}

export function ConversationList({ state, onSearch }: { state: AppState; onSearch: () => void }) {
  const prefs = useAppPrefs();
  const listed = listedConversations(state);
  const pinned = listed.filter((c) => c.pinnedAt);
  const rest = listed.filter((c) => !c.pinnedAt);
  const title = listTitle(state, prefs.inboxSortMode);
  const vacant = emptyView(state, prefs.inboxSortMode);
  const [menu, setMenu] = useState<Menu | null>(null);
  const previewSeed = useRef(contextPreview()).current;
  const menuSeed = useRef(contextMenuSeed(previewSeed)).current;
  const renameSeed = useRef(renamePreview()).current;
  const [renamingID, setRenamingID] = useState<string | null>(null);
  const [customSnooze, setCustomSnooze] = useState<{
    id: string;
    anchor: DOMRect;
    returnFocus: HTMLElement | null;
  } | null>(null);
  const searchShortcut = formatShortcutLabel(getBinding("focusSearch"));
  const composeShortcut = formatShortcutLabel(getBinding("newMessage"));
  const listRef = useRef<HTMLElement>(null);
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
    openConversationMenuImpl = (id, row) => {
      const point = rowMenuPoint(row);
      setMenu({
        id,
        x: point.x,
        y: point.y,
        returnTo: contextMenuReturnTarget(row) ?? row,
      });
    };
    return () => {
      openConversationMenuImpl = null;
    };
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !state.selectedID) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !list.contains(active)) return;
    const fromRow = active.closest<HTMLElement>(".conv-row, .pin-cell");
    if (!fromRow) return;
    const next = list.querySelector<HTMLElement>(
      `[data-conversation-id="${CSS.escape(state.selectedID)}"]`,
    );
    if (!next || next === fromRow || next.contains(active)) return;
    next.focus({ preventScroll: true });
  }, [state.selectedID]);

  return (
    <section
      ref={listRef}
      className={drag.zone?.type === "eject" ? "list-pane is-eject-target" : "list-pane"}
    >
      <PanelResizeHandle panel="conversationList" edge="end" />
      <header className="list-header">
        <div className="list-title-block">
          <div className="list-title">{title}</div>
          {listed.length > 0 ? <div className="list-count">{listed.length}</div> : null}
        </div>
        <div className="list-header-actions">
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
      <div className="list-scroll">
        {listed.length === 0 ? (
          <div className="empty">
            <EmptyState
              well
              icon={vacant.icon}
              kicker={vacant.kicker}
              tone={vacant.tone}
              title={vacant.title}
              detail={vacant.detail}
              action={emptyAction(state, vacant.compose)}
            />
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
              openSubmenuLabel={menu.seeded ? menuSeed.submenu : null}
              onClose={() => setMenu(null)}
            >
              <ConversationActionsMenu
                state={state}
                conversation={conversation}
                emptyPanel={menu.seeded ? menuSeed.emptyPanel : null}
                onClose={() => setMenu(null)}
                onRename={() => setRenamingID(menu.id)}
                onCustomRemind={() =>
                  setCustomSnooze({
                    id: conversation.id,
                    anchor: new DOMRect(menu.x, menu.y, 1, 1),
                    returnFocus: menu.returnTo,
                  })
                }
              />
            </ContextMenu>
          );
        })()
      ) : null}
      {customSnooze ? (
        <SnoozePopover
          conversationID={customSnooze.id}
          anchor={customSnooze.anchor}
          onPick={(until) => {
            actions().snooze(customSnooze.id, until);
            setCustomSnooze(null);
          }}
          onWake={() => {
            actions().unsnooze(customSnooze.id);
            setCustomSnooze(null);
          }}
          returnFocus={customSnooze.returnFocus}
          onClose={() => setCustomSnooze(null)}
        />
      ) : null}
    </section>
  );
}

function PinCell({
  state,
  conversation,
  renaming,
  actionsOpen,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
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
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtnRef = useRef<HTMLButtonElement>(null);
  const open = () => actions().selectConversation(conversation.id);
  return (
    <div
      className={[
        "pin-cell",
        selected || splitOpen ? "is-selected" : "",
        conversation.unread ? "is-unread" : "",
        splitOpen ? "is-split" : "",
        source ? "is-split-source" : "",
        snoozeOpen || actionsOpen ? "is-actions-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-conversation-id={conversation.id}
      role="button"
      tabIndex={0}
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
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, snoozeOpen, onOpen: open, onOpenMenu: onMenu })}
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
      <RowHoverActions
        state={state}
        conversation={conversation}
        snoozeOpen={snoozeOpen}
        menuOpen={actionsOpen}
        snoozeBtnRef={snoozeBtnRef}
        onToggleSnooze={() => setSnoozeOpen((open) => !open)}
        onOpenMenu={onMenu}
      />
      {snoozeOpen && snoozeBtnRef.current ? (
        <SnoozePopover
          conversationID={conversation.id}
          anchor={snoozeBtnRef.current.getBoundingClientRect()}
          onPick={(until) => {
            actions().snooze(conversation.id, until);
            setSnoozeOpen(false);
          }}
          onWake={() => {
            actions().unsnooze(conversation.id);
            setSnoozeOpen(false);
          }}
          returnFocus={snoozeBtnRef.current}
          onClose={() => setSnoozeOpen(false)}
        />
      ) : null}
    </div>
  );
}

function ConversationRow({
  state,
  conversation,
  renaming,
  actionsOpen,
  onBeginRename,
  onRenameEnd,
  onMenu,
}: {
  state: AppState;
  conversation: Conversation;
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
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtnRef = useRef<HTMLButtonElement>(null);
  const open = () => actions().selectConversation(conversation.id);

  return (
    <div
      className={[
        "conv-row",
        selected || splitOpen ? "is-selected" : "",
        splitOpen ? "is-split" : "",
        source ? "is-split-source" : "",
        conversation.unread ? "is-unread" : "",
        snoozeOpen || actionsOpen ? "is-actions-open" : "",
      ].join(" ")}
      data-conversation-id={conversation.id}
      role="button"
      tabIndex={0}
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
      onKeyDown={(e) => handleRowChromeKeys(e, { renaming, snoozeOpen, onOpen: open, onOpenMenu: onMenu })}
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
          <RowHoverActions
            state={state}
            conversation={conversation}
            snoozeOpen={snoozeOpen}
            menuOpen={actionsOpen}
            snoozeBtnRef={snoozeBtnRef}
            onToggleSnooze={() => setSnoozeOpen((open) => !open)}
            onOpenMenu={onMenu}
          />
        </span>
      </div>
      <div className="conv-snippet">{preview}</div>
      {snoozeOpen && snoozeBtnRef.current ? (
        <SnoozePopover
          conversationID={conversation.id}
          anchor={snoozeBtnRef.current.getBoundingClientRect()}
          onPick={(until) => {
            actions().snooze(conversation.id, until);
            setSnoozeOpen(false);
          }}
          onWake={() => {
            actions().unsnooze(conversation.id);
            setSnoozeOpen(false);
          }}
          returnFocus={snoozeBtnRef.current}
          onClose={() => setSnoozeOpen(false)}
        />
      ) : null}
    </div>
  );
}

function RowHoverActions({
  state,
  conversation,
  snoozeOpen,
  menuOpen,
  snoozeBtnRef,
  onToggleSnooze,
  onOpenMenu,
}: {
  state: AppState;
  conversation: Conversation;
  snoozeOpen: boolean;
  menuOpen: boolean;
  snoozeBtnRef: RefObject<HTMLButtonElement | null>;
  onToggleSnooze: () => void;
  onOpenMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  useShortcutBindings();
  const archiveHint = formatShortcutLabel(getBinding("archive"));
  const unreadHint = formatShortcutLabel(getBinding("markUnread"));
  const menuBinding = getBinding("openConversationMenu");
  const menuHint = formatShortcutLabel(menuBinding);
  const canArchive = conversation.mailbox === "inbox" || conversation.mailbox === "sent";
  const archived = conversation.mailbox === "archive";
  const unread = conversation.unread;
  const waiting = conversationWaitingStatus(conversation, state);
  const archiveLabel = archived ? "Unarchive" : "Archive";
  const readLabel = unread ? "Mark as read" : "Mark as unread";
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const chipClass = (key: string, on = false) =>
    ["icon-btn", "conv-hover-btn", on ? "is-on" : "", selectedKey === key ? "is-selected" : ""]
      .filter(Boolean)
      .join(" ");

  return (
    <span
      className="conv-hover-actions"
      role="toolbar"
      aria-label="Conversation actions"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {waiting ? (
        <span
          className={selectedKey === "waiting" ? "conv-hover-waiting is-selected" : "conv-hover-waiting"}
          onFocusCapture={() => setSelectedKey("waiting")}
          onPointerEnter={() => setSelectedKey("waiting")}
        >
          <WaitingDismissControl
            status={waiting}
            compact
            onClick={() => actions().toggleWaitingDismiss(conversation.id)}
          />
        </span>
      ) : null}
      {canArchive || archived ? (
        <button
          className={chipClass("archive")}
          type="button"
          data-row-action="archive"
          title={archiveHint ? `${archiveLabel} (${archiveHint})` : archiveLabel}
          aria-label={archiveLabel}
          onFocus={() => setSelectedKey("archive")}
          onPointerEnter={() => setSelectedKey("archive")}
          onClick={() => {
            if (archived) actions().unarchive(conversation.id);
            else actions().archive(conversation.id);
          }}
        >
          <Icon name="archive" size={15} />
        </button>
      ) : null}
      <button
        className={chipClass("read")}
        type="button"
        data-row-action="read"
        title={unreadHint ? `${readLabel} (${unreadHint})` : readLabel}
        aria-label={readLabel}
        onFocus={() => setSelectedKey("read")}
        onPointerEnter={() => setSelectedKey("read")}
        onClick={() => {
          if (unread) actions().markRead(conversation.id);
          else actions().markUnread(conversation.id);
        }}
      >
        <Icon name={unread ? "mailOpen" : "unread"} size={15} />
      </button>
      {conversation.mailbox !== "trash" && conversation.mailbox !== "spam" ? (
        <button
          ref={snoozeBtnRef}
          className={chipClass("snooze", snoozeOpen)}
          type="button"
          data-row-action="snooze"
          title="Remind me later"
          aria-label="Remind me later"
          aria-haspopup="dialog"
          aria-expanded={snoozeOpen}
          data-z8l-snooze=""
          onFocus={() => setSelectedKey("snooze")}
          onPointerEnter={() => setSelectedKey("snooze")}
          onClick={onToggleSnooze}
        >
          <Icon name="snooze" size={15} />
        </button>
      ) : null}
      <ListRestoreActions conversation={conversation} selected={selectedKey === "restore"} onSelect={() => setSelectedKey("restore")} />
      <ShortcutHint label="Conversation actions" binding={menuBinding} placement="bottom">
        <button
          className={chipClass("more", menuOpen)}
          type="button"
          data-row-action="more"
          title={menuHint ? `Conversation actions (${menuHint})` : "Conversation actions"}
          aria-label="Conversation actions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onFocus={() => setSelectedKey("more")}
          onPointerEnter={() => setSelectedKey("more")}
          onClick={(event) => {
            const row = event.currentTarget.closest<HTMLElement>(".conv-row, .pin-cell");
            if (!row) return;
            const opener = contextMenuReturnTarget(row) ?? row;
            const point = rowMenuPoint(row);
            onOpenMenu(point.x, point.y, opener);
          }}
        >
          <Icon name="more" size={15} />
        </button>
      </ShortcutHint>
    </span>
  );
}

function ListRestoreActions({
  conversation,
  selected,
  onSelect,
}: {
  conversation: Conversation;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const archiveHint = formatShortcutLabel(getBinding("archive"));
  if (conversation.mailbox === "spam") {
    return (
      <span className="conv-row-actions">
        <button
          className={selected ? "ghost-chip conv-restore is-selected" : "ghost-chip conv-restore"}
          type="button"
          data-row-action="restore"
          title={archiveHint ? `Not Spam (${archiveHint})` : "Not Spam"}
          onFocus={onSelect}
          onPointerEnter={onSelect}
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
  return null;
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
  if (target?.closest("button, input, .conv-hover-actions, .name-rename")) return;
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

function emptyAction(state: AppState, compose?: boolean) {
  if (state.dataMode === "real" && !state.uiPreview && !state.google) {
    return (
      <button className="ghost-chip empty-connect" type="button" onClick={() => actions().openSettings("accounts")}>
        Open Accounts
      </button>
    );
  }
  if (state.dataMode === "real" && !state.uiPreview && state.google) {
    return (
      <button
        className="ghost-chip empty-connect"
        type="button"
        onClick={() => void actions().resync()}
        disabled={Boolean(state.syncLabel)}
      >
        {state.syncLabel ? "Syncing…" : "Resync"}
      </button>
    );
  }
  if (!compose) return null;
  return (
    <button className="ghost-chip empty-connect" type="button" onClick={() => actions().beginCompose()}>
      New message
    </button>
  );
}

function emptyView(
  state: AppState,
  mode: InboxSortMode,
): {
  title: string;
  detail: string;
  kicker?: string;
  compose?: boolean;
  tone: EmptyTone;
  icon: Parameters<typeof EmptyState>[0]["icon"];
} {
  if (state.dataMode === "real" && !state.uiPreview && !state.google) {
    return {
      kicker: "Accounts",
      title: "Connect Google",
      detail: "Load your mailbox from Settings → Accounts.",
      tone: "default",
      icon: "imbox",
    };
  }
  if (state.dataMode === "real" && !state.uiPreview && state.authError) {
    return {
      kicker: "Sync",
      title: "Sync paused",
      detail: state.authError,
      tone: "error",
      icon: "noReply",
    };
  }
  if (state.dataMode === "real" && !state.uiPreview && state.syncLabel) {
    return {
      kicker: "Sync",
      title: "Syncing mail",
      detail: state.syncLabel,
      tone: "loading",
      icon: "unread",
    };
  }

  const nav = resolveNav(state.nav, mode);
  if (nav.kind === "unread") {
    return {
      kicker: "Unread",
      title: "You’re caught up",
      detail: "Nothing unread in this mailbox.",
      tone: "default",
      icon: "unread",
    };
  }
  if (nav.kind === "waiting") {
    return {
      kicker: "Waiting",
      title: "Inbox is clear",
      detail: "Nobody you’re waiting on right now.",
      tone: "default",
      icon: "noReply",
    };
  }
  if (nav.kind === "snoozed") {
    return {
      kicker: "Snoozed",
      title: "Nothing due",
      detail: "Remind-later threads return here when they’re due.",
      tone: "default",
      icon: "snooze",
    };
  }
  if (nav.kind === "scheduled") {
    return {
      kicker: "Scheduled",
      title: "None queued",
      detail: "Later sends wait here until they go out.",
      tone: "default",
      icon: "schedule",
    };
  }
  if (nav.kind === "z8l") {
    if (nav.bucket === "imbox") {
      return {
        kicker: "Inbox",
        title: "Inbox is empty",
        detail: "New mail will land here.",
        compose: true,
        tone: "default",
        icon: "imbox",
      };
    }
    if (nav.bucket === "feed") {
      return {
        kicker: "Feed",
        title: "Feed is empty",
        detail: "Newsletters and updates land here.",
        tone: "default",
        icon: "feed",
      };
    }
    return {
      kicker: "Paper Trail",
      title: "Paper Trail is empty",
      detail: "Receipts and records land here.",
      tone: "default",
      icon: "paperTrail",
    };
  }
  if (nav.kind === "tab") {
    return {
      kicker: nav.tab[0].toUpperCase() + nav.tab.slice(1),
      title: `Nothing in ${nav.tab}`,
      detail: "This tab is caught up.",
      tone: "default",
      icon: nav.tab,
    };
  }
  if (nav.kind === "label") {
    const name = state.gmailLabels.find((label) => label.id === nav.id)?.name ?? "that label";
    return {
      kicker: "Label",
      title: `Nothing labeled ${name}`,
      detail: "Labeled threads will show up here.",
      tone: "default",
      icon: "tag",
    };
  }
  if (nav.mailbox === "drafts") {
    return {
      kicker: "Drafts",
      title: "No unsent mail",
      detail: "Drafts stay here until you send or discard them.",
      compose: true,
      tone: "default",
      icon: "drafts",
    };
  }
  if (nav.mailbox === "trash") {
    return {
      kicker: "Trash",
      title: "Nothing to empty",
      detail: "Deleted threads land here before they’re gone for good.",
      tone: "default",
      icon: "trash",
    };
  }
  if (nav.mailbox === "spam") {
    return {
      kicker: "Spam",
      title: "Inbox looks clean",
      detail: "Junk and phishing land here.",
      tone: "default",
      icon: "spam",
    };
  }
  if (nav.mailbox === "archive") {
    return {
      kicker: "Archive",
      title: "Nothing archived",
      detail: "Archived threads stay out of the inbox here.",
      tone: "default",
      icon: "archive",
    };
  }
  return {
    kicker: nav.mailbox[0].toUpperCase() + nav.mailbox.slice(1),
    title: `Nothing in ${nav.mailbox}`,
    detail: "This mailbox is empty.",
    compose: nav.mailbox === "inbox",
    tone: "default",
    icon: nav.mailbox === "inbox" ? "imbox" : nav.mailbox,
  };
}
