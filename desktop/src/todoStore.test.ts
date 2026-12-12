import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation } from "./types";
import { autoRemoveTodoOnSend, shouldAutoRemoveTodoOnSend, todoSendRestoreByMessage } from "./todoStore";
import { TODO_GMAIL_LABEL_NAME } from "./todo";

const thread: Conversation = {
  id: "t1",
  accountID: "me@x.com",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "Hi",
  participantEmails: ["a@x.com"],
  lastMessageAt: "2020-01-01T00:00:00.000Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
  userLabelIDs: ["Label_todo"],
};

const labels = [{ id: "Label_todo", name: TODO_GMAIL_LABEL_NAME, type: "user" }];

test("auto-remove strips todo and records undo send restore", () => {
  todoSendRestoreByMessage.clear();
  let removed = false;
  let linger: string | null = null;
  let undoRan = false;
  const ok = autoRemoveTodoOnSend({
    conversation: thread,
    messageID: "m1",
    gmailLabels: labels,
    navKind: "todo",
    selectedID: "t1",
    removeLabel: () => {
      removed = true;
    },
    restoreLabel: () => {},
    setLinger: (id) => {
      linger = id;
    },
    recordUndo: () => {
      undoRan = true;
    },
  });
  assert.equal(ok, true);
  assert.equal(removed, true);
  assert.equal(linger, "t1");
  assert.equal(undoRan, true);
  assert.equal(shouldAutoRemoveTodoOnSend(thread, labels), "Label_todo");
  assert.equal(todoSendRestoreByMessage.get("m1")?.conversationID, "t1");
});