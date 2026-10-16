import { Bell, BellOff, Clock, Pencil, RotateCcw } from "lucide-react";
import { isThreadMuted } from "../appPrefs";
import { Icon } from "../icons";
import { getBinding } from "../shortcuts";
import { listSchedulePresets, resolveSchedulePreset } from "../schedulePresets";
import { formatSnoozeWhen, isSnoozed } from "../snooze";
import { actions, conversationWaitingStatus, type AppState } from "../store";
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
  idsTouching,
} from "../threadBulk";
import { waitingDismissLabel } from "./WaitingDismissControl";
import type { Conversation } from "../types";
import { LABEL_MENU_LABEL } from "../conversationActions";
import { LabelTagIcon } from "./LabelTag";
import { MenuDivider, MenuEmpty, MenuItem, MenuSubmenu } from "./ContextMenu";

export function ConversationActionsMenu({
  state,
  conversation,
  onClose,
  onRename,
  onCustomRemind,
  emptyPanel,
}: {
  state: AppState;
  conversation: Conversation;
  onClose: () => void;
  onRename: () => void;
  onCustomRemind?: () => void;
  /** Preview-only: render Label or Remind with nothing to pick. */
  emptyPanel?: "label" | "remind" | null;
}) {
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);
  const labels = emptyPanel === "label" ? [] : state.gmailLabels;
  const presets = emptyPanel === "remind" ? [] : listSchedulePresets();
  const applied = new Set(conversation.userLabelIDs ?? []);
  const canArchive = conversation.mailbox === "inbox" || conversation.mailbox === "sent";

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
      {conversation.mailbox !== "trash" && conversation.mailbox !== "spam" ? (
        <MenuSubmenu
          label="Remind me later"
          icon={<Icon name="snooze" size={14} />}
          shortcut={getBinding("remindLater")}
        >
          <div className="menu-kicker">Remind</div>
          {isSnoozed(conversation.id) ? (
            <MenuItem
              icon={<Icon name="snooze" size={14} />}
              onClick={() => run(() => bulkUnsnooze(conversation.id))}
            >
              Wake now
            </MenuItem>
          ) : null}
          {presets.length === 0 ? (
            <MenuEmpty title="No presets yet" detail="Open Remind me later to add the times you use most." />
          ) : (
            presets.map((preset) => {
              const until = resolveSchedulePreset(preset);
              return (
                <MenuItem
                  key={preset.id}
                  hint={formatSnoozeWhen(until)}
                  onClick={() => run(() => bulkSnooze(conversation.id, until))}
                >
                  {preset.label}
                </MenuItem>
              );
            })
          )}
          {onCustomRemind ? (
            <>
              <MenuDivider />
              <MenuItem
                icon={<Clock size={14} strokeWidth={1.75} />}
                onClick={() => run(() => onCustomRemind())}
              >
                Custom time…
              </MenuItem>
            </>
          ) : null}
        </MenuSubmenu>
      ) : null}
      <MenuItem icon={<Pencil size={14} strokeWidth={1.75} />} onClick={() => run(onRename)}>
        Rename
      </MenuItem>
      <MenuSubmenu label={LABEL_MENU_LABEL} icon={<Icon name="tag" size={14} />} shortcut={getBinding("openLabel")}>
        <div className="menu-kicker">Label</div>
        {labels.length === 0 ? (
          <MenuEmpty title="No labels yet" detail="Create labels in Settings to file this thread." />
        ) : (
          labels.map((label) => (
            <MenuItem
              key={label.id}
              icon={<LabelTagIcon label={label} />}
              checked={applied.has(label.id)}
              onClick={() => run(() => alignLabel(idsTouching(conversation.id), label.id, !applied.has(label.id)))}
            >
              {label.name}
            </MenuItem>
          ))
        )}
      </MenuSubmenu>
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
