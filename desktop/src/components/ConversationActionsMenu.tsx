import { AppWindow, Bell, BellOff, Copy, FileCode, Hash, Pencil, RotateCcw, Star } from "lucide-react";
import { isThreadMuted } from "../appPrefs";
import { desktopAPI } from "../desktopApi";
import { looksLikeHtml } from "../emailHtml";
import { Icon } from "../icons";
import { actions, conversationWaitingStatus, getState, type CountState } from "../store";
import {
  alignLabel,
  alignMute,
  alignPin,
  bulkMarkRead,
  bulkMarkUnread,
  bulkMove,
  bulkToggleTodo,
  bulkTrash,
  bulkWaiting,
  idsTouching,
} from "../threadBulk";
import { waitingDismissLabel } from "./WaitingDismissControl";
import type { Conversation, InboxTab, Mailbox, Message } from "../types";
import type { ThreadPickerKind } from "../threadPicker";
import { MenuDivider, MenuItem, MenuSubmenu } from "./ContextMenu";
import { PluginMenuItems } from "./PluginModals";
import { CopyLinkItems } from "./CopyLinkItems";
import { popOutThread } from "../popThread";
import { formatShortcut, getBinding } from "../shortcuts";
import { selfEmailSet } from "../person";
import { sortLabels } from "../labelStorage";
import { LabelTagIcon } from "./LabelTag";
import { SpaceMenuItems } from "./spaces/SpaceMenuItems";
import { conversationHasTodo, resolveTodoLabelId, sidebarUserLabels } from "../todo";
import { labelDisplayPath } from "../labelTree";

const MOVE_FOLDERS: { id: Mailbox; label: string; icon: "primary" | "archive" | "spam" | "trash" }[] = [
  { id: "inbox", label: "Inbox", icon: "primary" },
  { id: "archive", label: "Archive", icon: "archive" },
  { id: "spam", label: "Spam", icon: "spam" },
  { id: "trash", label: "Trash", icon: "trash" },
];

const INBOX_CATEGORIES: { id: InboxTab; label: string }[] = [
  { id: "primary", label: "Primary" },
  { id: "social", label: "Social" },
  { id: "promotions", label: "Promotions" },
  { id: "updates", label: "Updates" },
  { id: "forums", label: "Forums" },
];

/**
 * Mirrors the top-right TodoToggle button states: off = dashed ring
 * ("+ To do", click adds), on = solid neutral ring + check ("To do",
 * click completes — the button then plays the green Done sequence).
 */
function TodoMenuIcon({ on }: { on: boolean }) {
  const r = 6.25;
  const c = 2 * Math.PI * r;
  return (
    <span className={`thread-todo-ring${on ? " is-on" : ""}`} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16">
        <circle
          className="thread-todo-ring-track"
          cx="8" cy="8" r={r}
          style={on ? { stroke: "#b9b3a2", strokeDasharray: "none" } : undefined}
        />
        {on ? (
          <circle
            className="thread-todo-ring-value"
            cx="8" cy="8" r={r}
            strokeDasharray={c} strokeDashoffset={0}
            style={{ stroke: "#62665f" }}
          />
        ) : null}
      </svg>
      <span className={`thread-todo-ring-center ${on ? "is-on" : "is-add"}`}>
        {on ? (
          <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
            <path d="M2.5 6.5 4.8 8.8 9.5 3.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </span>
    </span>
  );
}

export function ConversationActionsMenu({
  state,
  conversation,
  onClose,
  onRename,
  onOpenPicker,
  onViewRaw,
  restore = null,
}: {
  state: CountState;
  conversation: Conversation;
  onClose: () => void;
  onRename: () => void;
  onOpenPicker?: (kind: ThreadPickerKind) => void;
  onViewRaw: (section: "headers" | "plain" | "html") => void;
  restore?: HTMLElement | null;
}) {
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);
  const canRemind = conversation.mailbox !== "trash" && conversation.mailbox !== "spam";
  const labels = sortLabels(sidebarUserLabels(getState().gmailLabels));
  const onLabels = new Set(conversation.userLabelIDs ?? []);
  const todoOn = conversationHasTodo(conversation, resolveTodoLabelId(getState().gmailLabels));
  const threadMessages = state.messages[conversation.id] ?? [];
  const htmlAvailable = threadMessages.some((message) => messageHasHtml(message));
  const sender = threadSender(conversation, threadMessages, selfEmails(state));

  return (
    <>
      <MenuItem
        icon={<Icon name="pin" size={14} />}
        onClick={() => run(() => alignPin(idsTouching(conversation.id), conversation.id))}
      >
        {conversation.pinnedAt ? "Unpin" : "Pin"}
      </MenuItem>
      <MenuItem
        icon={<AppWindow size={14} strokeWidth={1.75} />}
        hint={formatShortcut(getBinding("popThread"))}
        onClick={() => run(() => popOutThread(conversation.id))}
      >
        Pop out
      </MenuItem>
      {conversation.forkParentID ? (
        <MenuItem
          icon={<Icon name="fork" size={14} />}
          onClick={() => run(() => actions().unforkConversation(conversation.id))}
        >
          Merge back into original thread
        </MenuItem>
      ) : null}
      <MenuItem
        icon={muted ? <Bell size={14} strokeWidth={1.75} /> : <BellOff size={14} strokeWidth={1.75} />}
        onClick={() => run(() => alignMute(idsTouching(conversation.id), conversation.id))}
      >
        {muted ? "Unmute notifications" : "Mute notifications"}
      </MenuItem>
      {waiting ? (
        <MenuItem
          icon={<Icon name="noReply" size={14} />}
          onClick={() => run(() => bulkWaiting(idsTouching(conversation.id), getState().nav.kind === "waiting"))}
        >
          {waitingDismissLabel(waiting)}
        </MenuItem>
      ) : null}
      <MenuDivider />
      {conversation.unread ? (
        <MenuItem
          icon={<Icon name="mailOpen" size={14} />}
          onClick={() => run(() => bulkMarkRead(idsTouching(conversation.id)))}
        >
          Mark as read
        </MenuItem>
      ) : (
        <MenuItem
          icon={<Icon name="unread" size={14} />}
          onClick={() => run(() => bulkMarkUnread(idsTouching(conversation.id)))}
        >
          Mark as unread
        </MenuItem>
      )}
      <MenuItem
        icon={<Star size={14} strokeWidth={1.75} />}
        onClick={() =>
          run(() => applyImportant(conversation.id, !conversation.important))
        }
      >
        {conversation.important ? "Not important" : "Mark as important"}
      </MenuItem>
      <MenuItem
        icon={<TodoMenuIcon on={todoOn} />}
        hint={formatShortcut(getBinding("toggleTodo"))}
        onClick={() => run(() => bulkToggleTodo(idsTouching(conversation.id)))}
      >
        {todoOn ? "To do" : "+ To do"}
      </MenuItem>
      <MenuDivider />
      {canRemind ? (
        <MenuItem
          icon={<Icon name="snooze" size={14} />}
          onClick={() => run(() => onOpenPicker?.("snooze"))}
        >
          Remind me later
        </MenuItem>
      ) : null}
      <MenuItem icon={<Pencil size={14} strokeWidth={1.75} />} onClick={() => run(onRename)}>
        Rename
      </MenuItem>
      <MenuSubmenu label="Label" icon={<Icon name="tag" size={14} />}>
        {labels.length === 0 ? (
          <MenuItem disabled>No labels</MenuItem>
        ) : (
          labels.map((label) => {
            const on = onLabels.has(label.id);
            return (
              <MenuItem
                key={label.id}
                icon={<LabelTagIcon label={label} size={14} />}
                checked={on}
                onClick={() => run(() => alignLabel(idsTouching(conversation.id), label.id, !on))}
              >
                {labelDisplayPath(label.name)}
              </MenuItem>
            );
          })
        )}
      </MenuSubmenu>
      <MenuSubmenu label="Move" icon={<Icon name="folder" size={14} />}>
        {MOVE_FOLDERS.map((folder) => {
          const here = conversation.mailbox === folder.id;
          const moveThis = () => {
            if (here) return;
            run(() => bulkMove(conversation.id, folder.id as "inbox" | "archive" | "spam" | "trash"));
          };
          if (!sender) {
            return (
              <MenuItem
                key={folder.id}
                icon={<Icon name={folder.icon} size={14} />}
                checked={here}
                className={here ? "is-unavailable" : undefined}
                onClick={moveThis}
              >
                {folder.label}
              </MenuItem>
            );
          }
          return (
            <MenuSubmenu
              key={folder.id}
              label={folder.label}
              icon={<Icon name={folder.icon} size={14} />}
              checked={here}
              unavailable={here}
              onActivate={moveThis}
            >
              <MenuItem
                checked={here}
                className={here ? "is-unavailable" : undefined}
                onClick={moveThis}
              >
                This conversation
              </MenuItem>
              <MenuItem
                onClick={() =>
                  run(() =>
                    applyRouteSender(sender, { kind: "mailbox", mailbox: folder.id as "inbox" | "archive" | "spam" | "trash" }, conversation.id),
                  )
                }
              >
                All mail from this sender
              </MenuItem>
            </MenuSubmenu>
          );
        })}
        <MenuDivider />
        {INBOX_CATEGORIES.map((tab) => {
          const here = (conversation.inboxTab || "primary") === tab.id;
          const moveThis = () => {
            if (here) return;
            run(() => applyInboxCategory(conversation.id, tab.id));
          };
          if (!sender) {
            return (
              <MenuItem
                key={tab.id}
                icon={<Icon name={tab.id} size={14} />}
                checked={here}
                className={here ? "is-unavailable" : undefined}
                onClick={moveThis}
              >
                {tab.label}
              </MenuItem>
            );
          }
          return (
            <MenuSubmenu
              key={tab.id}
              label={tab.label}
              icon={<Icon name={tab.id} size={14} />}
              checked={here}
              unavailable={here}
              onActivate={moveThis}
            >
              <MenuItem
                checked={here}
                className={here ? "is-unavailable" : undefined}
                onClick={moveThis}
              >
                This conversation
              </MenuItem>
              <MenuItem
                onClick={() => run(() => applyRouteSender(sender, { kind: "category", tab: tab.id }, conversation.id))}
              >
                All mail from this sender
              </MenuItem>
            </MenuSubmenu>
          );
        })}
      </MenuSubmenu>
      <SpaceMenuItems conversation={conversation} onClose={onClose} />
      <PluginMenuItems conversationId={conversation.id} restore={restore} onClose={onClose} />
      {conversation.localTitle?.trim() ? (
        <MenuItem
          icon={<RotateCcw size={14} strokeWidth={1.75} />}
          onClick={() => run(() => actions().renameConversation(conversation.id, null))}
        >
          Reset to subject
        </MenuItem>
      ) : null}
      <MenuDivider />
      <MenuSubmenu label="Copy" icon={<Copy size={14} strokeWidth={1.75} />}>
        <CopyLinkItems
          conversation={conversation}
          messages={state.messages[conversation.id] ?? []}
          message={null}
          selfEmails={selfEmails(state)}
          details
          onDone={onClose}
        />
        <MenuDivider />
        <MenuItem
          icon={<Hash size={14} strokeWidth={1.75} />}
          onClick={() => {
            void navigator.clipboard.writeText(conversation.id);
            onClose();
          }}
        >
          Copy database ID
        </MenuItem>
      </MenuSubmenu>
      <MenuDivider />
      <MenuItem
        icon={<FileCode size={14} strokeWidth={1.75} />}
        disabled={!htmlAvailable}
        onClick={() => {
          if (!htmlAvailable) return;
          run(() => onViewRaw("html"));
        }}
      >
        View HTML
      </MenuItem>
      <MenuDivider />
      <MenuItem
        danger
        icon={<Icon name="trash" size={14} />}
        onClick={() => run(() => bulkTrash(idsTouching(conversation.id)))}
      >
        {conversation.mailbox === "trash" ? "Delete forever" : "Delete"}
      </MenuItem>
    </>
  );
}

function messageHasHtml(message: Message): boolean {
  return Boolean(message.rawHtmlBody?.trim() || message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : ""));
}

function selfEmails(state: CountState): Set<string> {
  return selfEmailSet(state.account, state.google?.email);
}

function threadSender(
  conversation: Conversation,
  messages: Message[],
  self: Set<string>,
): string | null {
  const inbound = [...messages].reverse().find((message) => !message.fromSelf && message.from.trim());
  if (inbound?.from) return inbound.from;
  if (conversation.lastFrom?.trim()) return conversation.lastFrom;
  return conversation.participantEmails.find((email) => !self.has(email.trim().toLowerCase())) ?? null;
}

function storeAction(name: string): ((...args: unknown[]) => unknown) | null {
  const fn = (actions() as Record<string, unknown>)[name];
  return typeof fn === "function" ? (fn as (...args: unknown[]) => unknown) : null;
}

/** Store actions own optimistic UI. Until they exist, the worker patches the cache after the IPC write. */
function applyInboxCategory(id: string, tab: InboxTab): void {
  const store = storeAction("setInboxCategory");
  if (store) {
    void store(id, tab);
    return;
  }
  void desktopAPI()?.setInboxCategory?.(id, tab);
}

function applyRouteSender(
  email: string,
  route:
    | { kind: "mailbox"; mailbox: "inbox" | "archive" | "spam" | "trash" }
    | { kind: "category"; tab: InboxTab },
  conversationID: string,
): void {
  const store = storeAction("routeSender");
  if (store) {
    void store(email, route, conversationID);
    return;
  }
  if (route.kind === "category") {
    applyInboxCategory(conversationID, route.tab);
    void desktopAPI()?.categorizeSender?.(email, route.tab);
    return;
  }
  void desktopAPI()?.routeSender?.(email, route);
}

function applyImportant(id: string, important: boolean): void {
  const store = storeAction("setImportant");
  if (store) {
    void store(id, important);
    return;
  }
  void desktopAPI()?.setImportant?.(id, important);
}
