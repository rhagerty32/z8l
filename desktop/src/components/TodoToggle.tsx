import { formatShortcut, getBinding } from "../shortcuts";
import { Icon } from "../icons";
import { actions, useAppPick } from "../store";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";

type Variant = "header" | "row";

export function TodoToggle({
  conversationID,
  variant,
  compact,
}: {
  conversationID: string;
  variant: Variant;
  compact?: boolean;
}) {
  const { gmailLabels, conversations } = useAppPick(["gmailLabels", "conversations"]);
  const conversation = conversations.find((item) => item.id === conversationID);
  const labelId = resolveTodoLabelId(gmailLabels);
  const on = conversation ? conversationHasTodo(conversation, labelId) : false;
  const title = on ? `Remove from To do (${formatShortcut(getBinding("toggleTodo"))})` : `Mark To do (${formatShortcut(getBinding("toggleTodo"))})`;

  if (variant === "header") {
    return (
      <button
        type="button"
        className={on ? "ghost-chip thread-todo is-on" : "ghost-chip thread-todo"}
        title={title}
        aria-label={on ? "Remove from To do" : "Mark To do"}
        aria-pressed={on}
        onClick={() => void actions().toggleTodo(conversationID)}
      >
        <Icon name="todo" size={14} />
        <span>To do</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      tabIndex={-1}
      className={["conv-quick-btn", on ? "is-on" : "", compact ? "is-compact" : ""].filter(Boolean).join(" ")}
      data-row-action="quick-todo"
      aria-label={title}
      title={title}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        void actions().toggleTodo(conversationID);
      }}
    >
      <Icon name="todo" size={14} />
    </button>
  );
}