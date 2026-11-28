import { Bell, BellOff, Pencil, RotateCcw } from "lucide-react";
import { isThreadMuted } from "../appPrefs";
import { Icon } from "../icons";
import { getBinding } from "../shortcuts";
import { actions, conversationWaitingStatus, type AppState } from "../store";
import {
  alignMute,
  alignPin,
  bulkArchive,
  bulkMarkRead,
  bulkMarkUnread,
  bulkSpam,
  bulkTrash,
  bulkWaiting,
  idsTouching,
} from "../threadBulk";
import { waitingDismissLabel } from "./WaitingDismissControl";
import type { Conversation } from "../types";
import type { ThreadPickerKind } from "../threadPicker";
import { MenuDivider, MenuItem } from "./ContextMenu";
import { CopyLinkItems } from "./CopyLinkItems";

export function ConversationActionsMenu({
  state,
  conversation,
  onClose,
  onRename,
  onOpenPicker,
}: {
  state: AppState;
  conversation: Conversation;
  onClose: () => void;
  onRename: () => void;
  onOpenPicker?: (kind: ThreadPickerKind) => void;
}) {
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);
  const canArchive = conversation.mailbox === "inbox" || conversation.mailbox === "sent";
  const canRemind = conversation.mailbox !== "trash" && conversation.mailbox !== "spam";

  return (
    <>
      <MenuItem
        icon={<Icon name="pin" size={14} />}
        shortcut={getBinding("togglePin")}
        onClick={() => run(() => alignPin(idsTouching(conversation.id), conversation.id))}
      >
        {conversation.pinnedAt ? "Unpin" : "Pin"}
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
        shortcut={getBinding("toggleMute")}
        onClick={() => run(() => alignMute(idsTouching(conversation.id), conversation.id))}
      >
        {muted ? "Unmute notifications" : "Mute notifications"}
      </MenuItem>
      {waiting ? (
        <MenuItem
          icon={<Icon name="noReply" size={14} />}
          shortcut={getBinding("dismissWaiting")}
          onClick={() => run(() => bulkWaiting(idsTouching(conversation.id), state.nav.kind === "waiting"))}
        >
          {waitingDismissLabel(waiting)}
        </MenuItem>
      ) : null}
      <MenuDivider />
      {conversation.unread ? (
        <MenuItem
          icon={<Icon name="mailOpen" size={14} />}
          shortcut={getBinding("markRead")}
          onClick={() => run(() => bulkMarkRead(idsTouching(conversation.id)))}
        >
          Mark as read
        </MenuItem>
      ) : (
        <MenuItem
          icon={<Icon name="unread" size={14} />}
          shortcut={getBinding("markUnread")}
          onClick={() => run(() => bulkMarkUnread(idsTouching(conversation.id)))}
        >
          Mark as unread
        </MenuItem>
      )}
      {canRemind ? (
        <MenuItem
          icon={<Icon name="snooze" size={14} />}
          shortcut={getBinding("remindLater")}
          onClick={() => run(() => onOpenPicker?.("snooze"))}
        >
          Remind me later
        </MenuItem>
      ) : null}
      <MenuItem icon={<Pencil size={14} strokeWidth={1.75} />} onClick={() => run(onRename)}>
        Rename
      </MenuItem>
      <MenuItem
        icon={<Icon name="tag" size={14} />}
        shortcut={getBinding("openLabel")}
        onClick={() => run(() => onOpenPicker?.("label"))}
      >
        Label
      </MenuItem>
      <MenuItem
        icon={<Icon name="folder" size={14} />}
        shortcut={getBinding("moveToFolder")}
        onClick={() => run(() => onOpenPicker?.("move"))}
      >
        Move
      </MenuItem>
      {conversation.localTitle?.trim() ? (
        <MenuItem
          icon={<RotateCcw size={14} strokeWidth={1.75} />}
          onClick={() => run(() => actions().renameConversation(conversation.id, null))}
        >
          Reset to subject
        </MenuItem>
      ) : null}
      <MenuDivider />
      {canArchive ? (
        <MenuItem
          icon={<Icon name="archive" size={14} />}
          shortcut={getBinding("archive")}
          onClick={() => run(() => bulkArchive(idsTouching(conversation.id)))}
        >
          Archive
        </MenuItem>
      ) : null}
      {conversation.mailbox === "archive" ? (
        <MenuItem
          icon={<Icon name="archive" size={14} />}
          shortcut={getBinding("archive")}
          onClick={() => run(() => bulkArchive(idsTouching(conversation.id)))}
        >
          Unarchive
        </MenuItem>
      ) : null}
      {conversation.mailbox === "spam" ? (
        <MenuItem
          icon={<Icon name="spam" size={14} />}
          shortcut={getBinding("spam")}
          onClick={() => run(() => bulkSpam(idsTouching(conversation.id)))}
        >
          Not spam
        </MenuItem>
      ) : conversation.mailbox !== "trash" ? (
        <MenuItem
          icon={<Icon name="spam" size={14} />}
          shortcut={getBinding("spam")}
          onClick={() => run(() => bulkSpam(idsTouching(conversation.id)))}
        >
          Move to spam
        </MenuItem>
      ) : null}
      <MenuDivider />
      <CopyLinkItems
        conversation={conversation}
        messages={state.messages[conversation.id] ?? []}
        message={null}
        onDone={onClose}
      />
      <MenuDivider />
      <MenuItem
        danger
        icon={<Icon name="trash" size={14} />}
        shortcut={getBinding("trash")}
        onClick={() => run(() => bulkTrash(idsTouching(conversation.id)))}
      >
        {conversation.mailbox === "trash" ? "Delete forever" : "Delete"}
      </MenuItem>
    </>
  );
}
