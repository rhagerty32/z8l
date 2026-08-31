import { isThreadMuted, setThreadMuted } from "../appPrefs";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { listSchedulePresets, resolveSchedulePreset } from "../schedulePresets";
import { formatSnoozeWhen, isSnoozed } from "../snooze";
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { waitingDismissLabel } from "./WaitingDismissControl";
import type { Conversation } from "../types";
import { LabelTagIcon } from "./LabelTag";
import { MenuDivider, MenuSubmenu } from "./ContextMenu";

export function ConversationActionsMenu({
  state,
  conversation,
  onClose,
  onRename,
}: {
  state: AppState;
  conversation: Conversation;
  onClose: () => void;
  onRename: () => void;
}) {
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);
  const waitingHint = formatShortcutLabel(getBinding("dismissWaiting"));
  const labels = state.gmailLabels;
  const applied = new Set(conversation.userLabelIDs ?? []);
  const canArchive = conversation.mailbox === "inbox" || conversation.mailbox === "sent";
  const archiveHint = formatShortcutLabel(getBinding("archive"));
  const spamHint = formatShortcutLabel(getBinding("spam"));

  return (
    <>
      <button type="button" onClick={() => run(() => actions().togglePin(conversation.id))}>
        {conversation.pinnedAt ? "Unpin" : "Pin"}
      </button>
      {conversation.forkParentID ? (
        <button type="button" onClick={() => run(() => actions().unforkConversation(conversation.id))}>
          Merge back into original thread
        </button>
      ) : null}
      <button type="button" onClick={() => run(() => setThreadMuted(conversation.id, !muted))}>
        {muted ? "Unmute notifications" : "Mute notifications"}
      </button>
      {waiting ? (
        <button type="button" onClick={() => run(() => actions().toggleWaitingDismiss(conversation.id))}>
          {waitingDismissLabel(waiting)}
          {waitingHint ? <span className="menu-hint">{waitingHint}</span> : null}
        </button>
      ) : null}
      <MenuDivider />
      <button
        type="button"
        disabled={conversation.unread}
        onClick={() => run(() => actions().markUnread(conversation.id))}
      >
        Mark as Unread
      </button>
      {conversation.mailbox !== "trash" && conversation.mailbox !== "spam" ? (
        <MenuSubmenu label="Remind me later">
          {isSnoozed(conversation.id) ? (
            <button type="button" onClick={() => run(() => actions().unsnooze(conversation.id))}>
              Wake now
            </button>
          ) : null}
          {listSchedulePresets().map((preset) => {
            const until = resolveSchedulePreset(preset);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => run(() => actions().snooze(conversation.id, until))}
              >
                {preset.label}
                <span className="menu-hint">{formatSnoozeWhen(until)}</span>
              </button>
            );
          })}
        </MenuSubmenu>
      ) : null}
      <button type="button" onClick={() => run(onRename)}>
        Rename
      </button>
      {labels.length > 0 ? (
        <MenuSubmenu label="Label">
          {labels.map((label) => (
            <button
              key={label.id}
              type="button"
              className={applied.has(label.id) ? "is-checked" : undefined}
              onClick={() => run(() => actions().toggleUserLabel(label.id, conversation.id))}
            >
              <LabelTagIcon label={label} />
              <span>{label.name}</span>
              {applied.has(label.id) ? <span className="menu-check">✓</span> : null}
            </button>
          ))}
        </MenuSubmenu>
      ) : null}
      {conversation.localTitle?.trim() ? (
        <button type="button" onClick={() => run(() => actions().renameConversation(conversation.id, null))}>
          Reset to Subject
        </button>
      ) : null}
      <MenuDivider />
      {canArchive ? (
        <button type="button" onClick={() => run(() => actions().archive(conversation.id))}>
          Archive
          {archiveHint ? <span className="menu-hint">{archiveHint}</span> : null}
        </button>
      ) : null}
      {conversation.mailbox === "archive" ? (
        <button type="button" onClick={() => run(() => actions().unarchive(conversation.id))}>
          Unarchive
          {archiveHint ? <span className="menu-hint">{archiveHint}</span> : null}
        </button>
      ) : null}
      {conversation.mailbox === "spam" ? (
        <button type="button" onClick={() => run(() => actions().setSpam(conversation.id, false))}>
          Not Spam
          {archiveHint ? <span className="menu-hint">{archiveHint}</span> : null}
        </button>
      ) : conversation.mailbox !== "trash" ? (
        <button type="button" onClick={() => run(() => actions().setSpam(conversation.id, true))}>
          Move to Spam
          {spamHint ? <span className="menu-hint">{spamHint}</span> : null}
        </button>
      ) : null}
      <MenuDivider />
      <button className="danger" type="button" onClick={() => run(() => actions().trash(conversation.id))}>
        {conversation.mailbox === "trash" ? "Delete Forever" : "Delete"}
      </button>
    </>
  );
}
