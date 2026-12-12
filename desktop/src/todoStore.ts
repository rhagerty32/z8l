import { pushActionToast } from "./actionToast";
import type { Conversation } from "./types";
import {
  TODO_REMOVED_TOAST_MS,
  conversationHasTodo,
  resolveTodoLabelId,
} from "./todo";

export type TodoSendRestore = { conversationID: string; labelID: string };

/** Undo send restores a todo label when reply send was cancelled during the undo window. */
export const todoSendRestoreByMessage = new Map<string, TodoSendRestore>();

export type TodoAutoRemoveInput = {
  conversation: Conversation;
  messageID: string;
  gmailLabels: { id: string; name: string; type: string }[];
  navKind: string;
  selectedID: string | null;
  removeLabel: (conversationID: string, labelID: string) => void;
  restoreLabel: (conversationID: string, labelID: string) => void;
  setLinger: (conversationID: string | null) => void;
  recordUndo: (undo: () => void, redo: () => void) => void;
};

export function shouldAutoRemoveTodoOnSend(conversation: Conversation, gmailLabels: TodoAutoRemoveInput["gmailLabels"]): string | null {
  const labelID = resolveTodoLabelId(gmailLabels);
  if (!labelID) return null;
  return conversationHasTodo(conversation, labelID) ? labelID : null;
}

export function autoRemoveTodoOnSend(input: TodoAutoRemoveInput): boolean {
  const labelID = shouldAutoRemoveTodoOnSend(input.conversation, input.gmailLabels);
  if (!labelID) return false;
  const { conversation, messageID } = input;
  todoSendRestoreByMessage.set(messageID, { conversationID: conversation.id, labelID });
  input.removeLabel(conversation.id, labelID);
  if (input.navKind === "todo" && input.selectedID === conversation.id) {
    input.setLinger(conversation.id);
  }
  const undo = () => {
    todoSendRestoreByMessage.delete(messageID);
    input.restoreLabel(conversation.id, labelID);
    input.setLinger(null);
  };
  const redo = () => {
    todoSendRestoreByMessage.set(messageID, { conversationID: conversation.id, labelID });
    input.removeLabel(conversation.id, labelID);
    if (input.navKind === "todo" && input.selectedID === conversation.id) input.setLinger(conversation.id);
  };
  input.recordUndo(undo, redo);
  pushActionToast(
    {
      verb: "Removed from To do",
      undoable: true,
      ttlMs: TODO_REMOVED_TOAST_MS,
      action: { label: "Undo", run: undo },
    },
    Date.now(),
  );
  return true;
}

export function restoreTodoAfterUnsend(messageID: string, restoreLabel: (conversationID: string, labelID: string) => void) {
  const hit = todoSendRestoreByMessage.get(messageID);
  if (!hit) return;
  todoSendRestoreByMessage.delete(messageID);
  restoreLabel(hit.conversationID, hit.labelID);
}