import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, Bell, BellOff } from "lucide-react";
import { isThreadMuted, useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { formatShortcut, getBinding } from "../shortcuts";
import { popOutThread } from "../popThread";
import { openThreadPicker } from "../threadPicker";
import { alignMute, alignPin, bulkArchive, bulkMarkRead, bulkMarkUnread, bulkSpam, bulkToggleTodo, bulkTrash, idsTouching } from "../threadBulk";
import { holdQuickRow, installListInputMode } from "../rowQuickInput";
import { subscribeThreadMultiSelect } from "../threadMultiSelect";
import type { Conversation } from "../types";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";
import { useAppPick } from "../store";
import { quickMeta, quickTodoMeta, type QuickIcon, type QuickMeta, type RowQuickAction } from "../rowQuickActions";

export type QuickResolved = Omit<QuickMeta, "icon" | "disabled" | "run"> & {
  icon: ReactNode;
  /** Shown instead of running: why this slot can't act here. */
  disabled?: boolean;
  run: (ids: string[], anchor: HTMLElement) => void;
};

const SZ = 14;
const lucide = { size: SZ, strokeWidth: 1.75, "aria-hidden": true } as const;

function iconFor(icon: QuickIcon): ReactNode {
  switch (icon) {
    case "bell":
      return <Bell {...lucide} />;
    case "bellOff":
      return <BellOff {...lucide} />;
    case "popOut":
      return <AppWindow {...lucide} />;
    case "todoList":
      return <Icon name="todoList" size={13} />;
    default:
      return <Icon name={icon} size={SZ} />;
  }
}

/** Each action calls the same threadBulk / picker / pop-out function the keyboard handler and the right-click menu call. */
export function resolveQuick(
  action: RowQuickAction,
  c: Conversation,
  todoLabelId: string | null,
): QuickResolved | null {
  const meta =
    action === "todo"
      ? quickTodoMeta(todoLabelId ? conversationHasTodo(c, todoLabelId) : false)
      : quickMeta(action, { mailbox: c.mailbox, unread: c.unread, pinned: Boolean(c.pinnedAt), muted: isThreadMuted(c.id) });
  if (!meta) return null;
  const runs: Record<QuickMeta["run"], QuickResolved["run"]> = {
    none: () => {},
    archive: (ids) => bulkArchive(ids),
    markRead: (ids) => bulkMarkRead(ids),
    markUnread: (ids) => bulkMarkUnread(ids),
    remind: (_ids, anchor) => openThreadPicker("snooze", c.id, anchor),
    pin: (ids) => alignPin(ids, c.id),
    mute: (ids) => alignMute(ids, c.id),
    spam: (ids) => bulkSpam(ids),
    trash: (ids) => bulkTrash(ids),
    pop: () => popOutThread(c.id),
    todo: (ids) => bulkToggleTodo(ids),
  };
  return { ...meta, icon: iconFor(meta.icon), run: runs[meta.run] };
}

/** Run one quick action on the row, or on the checked set when the row is checked. */
export function runRowQuick(
  action: RowQuickAction,
  conversation: Conversation,
  todoLabelId: string | null,
  anchor: HTMLElement,
): boolean {
  const resolved = resolveQuick(action, conversation, todoLabelId);
  if (!resolved || resolved.disabled) return false;
  resolved.run(idsTouching(conversation.id), anchor);
  return true;
}

/** Two stacked icon buttons in the row gutter. The gutter is on the left while the sidebar is open, and on the right while it is closed. Never in the tab order; never moves layout. */
export function RowQuickActions({ conversation }: { conversation: Conversation }) {
  const prefs = useAppPrefs();
  const { gmailLabels } = useAppPick(["gmailLabels"]);
  const todoLabelId = resolveTodoLabelId(gmailLabels);
  const slots = prefs.rowQuickActions;
  // A number, so a row only re-renders when how many threads its buttons touch changes (checked set grew or shrank).
  const touching = useSyncExternalStore(
    subscribeThreadMultiSelect,
    () => idsTouching(conversation.id).length,
    () => 1,
  );
  useEffect(installListInputMode, []);
  if (slots.top === "none" && slots.bottom === "none") return null;
  return (
    <div className="conv-quick" role="group" aria-label="Quick actions">
      <QuickButton slot="top" action={slots.top} conversation={conversation} touching={touching} todoLabelId={todoLabelId} />
      <QuickButton slot="bottom" action={slots.bottom} conversation={conversation} touching={touching} todoLabelId={todoLabelId} />
    </div>
  );
}

function QuickButton({
  slot,
  action,
  conversation,
  touching,
  todoLabelId,
}: {
  slot: "top" | "bottom";
  action: RowQuickAction;
  conversation: Conversation;
  touching: number;
  todoLabelId: string | null;
}) {
  const r = resolveQuick(action, conversation, todoLabelId);
  if (!r) return <span className="conv-quick-btn is-empty" aria-hidden="true" />;
  const label = touching > 1 && !r.disabled ? `${r.label} ${touching} threads` : r.label;
  const button = (
    <button
      type="button"
      tabIndex={-1}
      className={["conv-quick-btn", r.tone === "danger" ? "is-danger" : "", r.on ? "is-on" : ""].filter(Boolean).join(" ")}
      data-row-action={`quick-${slot}`}
      data-quick-action={action}
      aria-label={label}
      aria-disabled={r.disabled ? true : undefined}
      title={r.disabled || !r.binding ? label : `${label} (${formatShortcut(getBinding(r.binding))})`}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (r.disabled) return;
        const list = event.currentTarget.closest<HTMLElement>(".list-rows");
        // Read the check set at click time, exactly as the right-click menu does.
        r.run(idsTouching(conversation.id), event.currentTarget);
        // The next row slides under a still pointer. :hover stays on the row that left.
        if (list && (action === "archive" || action === "trash" || action === "spam")) {
          holdQuickRow(event.clientX, event.clientY);
        }
      }}
    >
      {r.icon}
    </button>
  );
  return button;
}
