import { formatShortcut, getBinding, shortcutKeyParts } from "../shortcuts";
import { Icon } from "../icons";
import { actions, useAppPick } from "../store";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";
import { Keycaps } from "./ShortcutHint";

export function TodoToggle({ conversationID }: { conversationID: string }) {
  const { gmailLabels, conversations } = useAppPick(["gmailLabels", "conversations"]);
  const conversation = conversations.find((item) => item.id === conversationID);
  const labelId = resolveTodoLabelId(gmailLabels);
  const on = conversation ? conversationHasTodo(conversation, labelId) : false;
  const binding = getBinding("toggleTodo");
  const title = on
    ? `Remove from To do (${formatShortcut(binding)})`
    : `Mark To do (${formatShortcut(binding)})`;

  return (
    <button
      type="button"
      className={on ? "thread-todo is-on" : "thread-todo"}
      title={title}
      aria-label={on ? "Remove from To do" : "Mark To do"}
      aria-pressed={on}
      onClick={() => void actions().toggleTodo(conversationID)}
    >
      <Icon name={on ? "todoCircleCheck" : "todoCircle"} size={14} />
      <span className="thread-todo-label">To do</span>
      <Keycaps parts={shortcutKeyParts(binding)} />
    </button>
  );
}