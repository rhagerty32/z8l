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

/**
 * The hover pill: the two custom actions and the conversation ••• in one
 * left-to-right cluster over the row's top corner (right by default, where
 * it crossfades with the time; left if the user moved it). Absolutely
 * placed, so nothing in the row moves when it appears. Custom buttons are
 * never in the tab order; the ••• keeps its own focus reveal.
 *
 * `inert` is the Customize preview: same pill, same order, but the custom
 * actions only paint — the preview container swallows every click.
 */
export function RowQuickActions({
  conversation,
  more,
  inert = false,
}: {
  conversation: Conversation;
  more?: ReactNode;
  inert?: boolean;
}) {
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
  const custom = (["left", "right"] as const)
    .filter((slot) => slots[slot] !== "none")
    .map((slot) => (
      <QuickButton
        key={slot}
        slot={slot}
        action={slots[slot]}
        conversation={conversation}
        touching={touching}
        todoLabelId={todoLabelId}
        inert={inert}
      />
    ));
  if (custom.length === 0 && !more) return null;
  const ordered = slots.more === "start" ? [more, ...custom] : [...custom, more];
  return (
    <div
      className={`conv-quick conv-hover-cluster is-side-${slots.side}`}
      data-hover-side={slots.side}
      data-hover-more={slots.more}
      role="group"
      aria-label="Hover actions"
    >
      {ordered}
    </div>
  );
}

function QuickButton({
  slot,
  action,
  conversation,
  touching,
  todoLabelId,
  inert,
}: {
  slot: "left" | "right";
  action: RowQuickAction;
  conversation: Conversation;
  touching: number;
  todoLabelId: string | null;
  inert?: boolean;
}) {
  const r = resolveQuick(action, conversation, todoLabelId);
  if (!r) return null;
  const label = touching > 1 && !r.disabled ? `${r.label} ${touching} threads` : r.label;
  const className = ["conv-quick-btn", r.tone === "danger" ? "is-danger" : "", r.on ? "is-on" : ""].filter(Boolean).join(" ");
  if (inert) {
    return (
      <span className={className} data-row-action={`quick-${slot}`} data-quick-action={action} title={label} aria-hidden="true">
        {r.icon}
      </span>
    );
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      className={className}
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
}
