import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation, GmailLabel } from "./types";
import {
  TODO_GMAIL_LABEL_NAME,
  conversationHasTodo,
  findTodoLabel,
  applyHeldLabelRemoves,
  inTodoList,
  isSystemLabelName,
  isTodoBackingLabel,
  isTodoBackingLabelName,
  labelsForRowChips,
  resolveTodoLabelId,
  sidebarUserLabels,
  todoRemoteCount,
} from "./todo";

const todoLabel: GmailLabel = { id: "Label_abc", name: TODO_GMAIL_LABEL_NAME, type: "user" };
const work: GmailLabel = { id: "Label_work", name: "Work", type: "user" };

test("backing label name and hiding from sidebar labels", () => {
  assert.equal(isTodoBackingLabelName("z8l/to do"), true);
  assert.equal(isTodoBackingLabel(todoLabel), true);
  assert.equal(isTodoBackingLabel(work), false);
  assert.deepEqual(sidebarUserLabels([todoLabel, work]), [work]);
  // Snooze/mute mirrors and any future z8l/* label hide the same way.
  const snoozed: GmailLabel = { id: "Label_snoozed", name: "z8l/Snoozed", type: "user" };
  const muted: GmailLabel = { id: "Label_muted", name: "Z8L/Muted", type: "user" };
  assert.equal(isSystemLabelName("z8l/To do"), true);
  assert.equal(isSystemLabelName("Work/z8l"), false);
  assert.deepEqual(sidebarUserLabels([todoLabel, snoozed, muted, work]), [work]);
  assert.deepEqual(labelsForRowChips([todoLabel, work]), [work]);
  assert.deepEqual(findTodoLabel([work, todoLabel]), todoLabel);
  assert.equal(resolveTodoLabelId([work]), null);
});

test("conversation todo membership and linger row", () => {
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
    userLabelIDs: ["Label_abc"],
  };
  assert.equal(conversationHasTodo(thread, "Label_abc"), true);
  assert.equal(inTodoList(thread, { todoLabelId: "Label_abc", lingerId: null, selectedId: null }), true);
  const cleared = { ...thread, userLabelIDs: [] };
  assert.equal(inTodoList(cleared, { todoLabelId: "Label_abc", lingerId: "t1", selectedId: "t1" }), true);
  assert.equal(inTodoList(cleared, { todoLabelId: "Label_abc", lingerId: "t1", selectedId: "t2" }), false);
  // Trashed/spammed threads keep the label in Gmail but are not to-dos.
  assert.equal(inTodoList({ ...thread, mailbox: "trash" }, { todoLabelId: "Label_abc", lingerId: null, selectedId: null }), false);
  assert.equal(inTodoList({ ...thread, mailbox: "spam" }, { todoLabelId: "Label_abc", lingerId: "t1", selectedId: "t1" }), false);
});

test("a sync snapshot does not put a removed label back", () => {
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
    userLabelIDs: ["Label_abc", "Label_work"],
  };
  const held = new Map<string, Set<string>>([["t1", new Set(["Label_abc"])]]);
  const stripped = applyHeldLabelRemoves([thread], held);
  assert.deepEqual(stripped[0]?.userLabelIDs, ["Label_work"]);
  assert.equal(held.has("t1"), true);
  const clear = { ...thread, userLabelIDs: ["Label_work"] };
  const alreadyClear = applyHeldLabelRemoves([clear], held);
  assert.equal(alreadyClear[0], clear);
  assert.equal(held.has("t1"), true);
});

test("todo count uses Gmail threadsTotal", () => {
  assert.equal(todoRemoteCount(null, "Label_abc"), null);
  assert.equal(todoRemoteCount({ Label_abc: { threadsTotal: 7, threadsUnread: 2 } }, "Label_abc"), 7);
});