import assert from "node:assert/strict";
import test from "node:test";
import {
  dropCoveredLocalSend,
  overlayPendingSends,
  sentMessageRenderKey,
  rememberSentSwaps,
  queuedIDForMessage,
} from "./pendingSendOverlay.ts";
import type { Conversation, Message } from "./types.ts";

const ME = "me@example.com";
const ALIAS = "alias@example.com";

function conversation(patch: Partial<Conversation> & Pick<Conversation, "id">): Conversation {
  return {
    accountID: ME,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Hi",
    participantEmails: [ME, "ada@example.com"],
    lastMessageAt: "2026-01-01T00:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    ...patch,
  };
}

function bubble(patch: Partial<Message> & Pick<Message, "id" | "conversationID" | "sentAt">): Message {
  return {
    from: ME,
    body: "hello",
    recipientEmails: ["ada@example.com"],
    attachments: [],
    ...patch,
  };
}

test("reply plus unfocused live-sync keeps exactly one message", () => {
  const thread = conversation({ id: "thread-1" });
  const older = bubble({
    id: "old",
    conversationID: thread.id,
    sentAt: "2025-12-01T00:00:00.000Z",
    from: "ada@example.com",
    gmailMessageID: "m-old",
    body: "earlier",
  });
  const local = bubble({
    id: "local-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "on it",
  });
  const gmail = bubble({
    id: "gmail-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:02.000Z",
    gmailMessageID: "m-new",
    body: "on it",
  });
  const overlaid = overlayPendingSends({
    conversations: [thread],
    messages: { [thread.id]: [older, gmail] },
    localConversations: [thread],
    localMessages: { [thread.id]: [older, local] },
    pending: [{ conversationID: thread.id, kind: "reply", messageID: local.id }],
    selfEmails: [ME],
  });
  const shown = overlaid.messages[thread.id] ?? [];
  assert.deepEqual(
    shown.map((message) => message.id),
    ["old", "gmail-reply"],
  );
  assert.equal(overlaid.messageSwaps[0]?.localID, local.id);
  assert.equal(overlaid.messageSwaps[0]?.gmailID, gmail.id);
});

test("two quick replies stay two messages after Gmail copies arrive", () => {
  const thread = conversation({ id: "thread-1" });
  const local1 = bubble({
    id: "local-1",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "first reply",
  });
  const local2 = bubble({
    id: "local-2",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:03.000Z",
    body: "second reply",
  });
  const gmail1 = bubble({
    id: "gmail-1",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-1",
    body: "first reply",
  });
  const gmail2 = bubble({
    id: "gmail-2",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:04.000Z",
    gmailMessageID: "m-2",
    body: "second reply",
  });
  const overlaid = overlayPendingSends({
    conversations: [thread],
    messages: { [thread.id]: [gmail1, gmail2] },
    localConversations: [thread],
    localMessages: { [thread.id]: [local1, local2] },
    pending: [
      { conversationID: thread.id, kind: "reply", messageID: local1.id },
      { conversationID: thread.id, kind: "reply", messageID: local2.id },
    ],
    selfEmails: [ME],
  });
  assert.deepEqual(
    (overlaid.messages[thread.id] ?? []).map((message) => message.id),
    ["gmail-1", "gmail-2"],
  );
});

test("send-as alias reply deduplicates to one message", () => {
  const thread = conversation({ id: "thread-1" });
  const local = bubble({
    id: "local-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "alias note",
  });
  const gmail = bubble({
    id: "gmail-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:01.000Z",
    from: ALIAS,
    fromSelf: true,
    gmailMessageID: "m-alias",
    body: "alias note",
  });
  const overlaid = overlayPendingSends({
    conversations: [thread],
    messages: { [thread.id]: [local, gmail] },
    localConversations: [thread],
    localMessages: { [thread.id]: [local] },
    pending: [{ conversationID: thread.id, kind: "reply", messageID: local.id }],
    selfEmails: [ME, ALIAS],
  });
  assert.deepEqual(
    (overlaid.messages[thread.id] ?? []).map((message) => message.id),
    ["gmail-reply"],
  );
});

test("forward stay-in-parent push keeps exactly one forward thread", () => {
  const parent = conversation({ id: "parent" });
  const localForward = conversation({
    id: "local-fwd",
    mailbox: "sent",
    inboxTab: null,
    subject: "Fwd: Hi",
    forwardParentID: parent.id,
    forwardSourceIDs: ["src-1"],
    lastMessageAt: "2026-01-01T00:00:00.000Z",
  });
  const gmailForward = conversation({
    id: "gmail-fwd",
    mailbox: "sent",
    inboxTab: null,
    subject: "Fwd: Hi",
    gmailThreadID: "t-fwd",
    forwardParentID: parent.id,
    forwardSourceIDs: ["src-1"],
    lastMessageAt: "2026-01-01T00:00:02.000Z",
  });
  const localMessage = bubble({
    id: "local-fwd-msg",
    conversationID: localForward.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "FYI",
  });
  const gmailMessage = bubble({
    id: "gmail-fwd-msg",
    conversationID: gmailForward.id,
    sentAt: "2026-01-01T00:00:02.000Z",
    gmailMessageID: "m-fwd",
    body: "FYI",
  });
  const overlaid = overlayPendingSends({
    conversations: [parent, localForward, gmailForward],
    messages: {
      [parent.id]: [],
      [localForward.id]: [localMessage],
      [gmailForward.id]: [gmailMessage],
    },
    localConversations: [parent, localForward],
    localMessages: { [parent.id]: [], [localForward.id]: [localMessage] },
    pending: [{ conversationID: localForward.id, kind: "new", messageID: localMessage.id }],
    selfEmails: [ME],
  });
  const forwards = overlaid.conversations.filter((item) => item.forwardParentID === parent.id);
  assert.equal(forwards.length, 1);
  assert.equal(forwards[0]?.id, gmailForward.id);
  assert.equal(overlaid.messages[localForward.id], undefined);
  assert.deepEqual(
    (overlaid.messages[gmailForward.id] ?? []).map((message) => message.id),
    ["gmail-fwd-msg"],
  );
});

test("new mail does not re-add the local conversation once Gmail's thread is present", () => {
  const local = conversation({ id: "local-new", mailbox: "sent", inboxTab: null, subject: "Hello" });
  const gmail = conversation({
    id: "gmail-new",
    mailbox: "sent",
    inboxTab: null,
    subject: "Hello",
    gmailThreadID: "t-new",
  });
  const localMessage = bubble({
    id: "local-msg",
    conversationID: local.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "Hello there",
  });
  const gmailMessage = bubble({
    id: "gmail-msg",
    conversationID: gmail.id,
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-new",
    body: "Hello there",
  });
  const overlaid = overlayPendingSends({
    conversations: [gmail],
    messages: { [gmail.id]: [gmailMessage] },
    localConversations: [local],
    localMessages: { [local.id]: [localMessage] },
    pending: [{ conversationID: local.id, kind: "new", messageID: localMessage.id }],
    selfEmails: [ME],
  });
  assert.equal(overlaid.conversations.some((item) => item.id === local.id), false);
  assert.equal(overlaid.conversations.some((item) => item.id === gmail.id), true);
  assert.equal(overlaid.conversationSwaps[0]?.gmailID, gmail.id);
});

test("undo window keeps the local send when Gmail has not copied it yet", () => {
  const thread = conversation({ id: "thread-1" });
  const older = bubble({
    id: "old",
    conversationID: thread.id,
    sentAt: "2025-12-01T00:00:00.000Z",
    from: "ada@example.com",
    gmailMessageID: "m-old",
  });
  const local = bubble({
    id: "local-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "hold this",
  });
  const overlaid = overlayPendingSends({
    conversations: [thread],
    messages: { [thread.id]: [older] },
    localConversations: [thread],
    localMessages: { [thread.id]: [older, local] },
    pending: [{ conversationID: thread.id, kind: "reply", messageID: local.id }],
    selfEmails: [ME],
  });
  assert.deepEqual(
    (overlaid.messages[thread.id] ?? []).map((message) => message.id),
    ["old", "local-reply"],
  );
});

test("handleSendResult cleanup drops the leftover local reply", () => {
  const thread = conversation({ id: "thread-1" });
  const local = bubble({
    id: "local-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:00.000Z",
    body: "done",
  });
  const gmail = bubble({
    id: "gmail-reply",
    conversationID: thread.id,
    sentAt: "2026-01-01T00:00:01.000Z",
    gmailMessageID: "m-new",
    body: "done",
  });
  const cleaned = dropCoveredLocalSend({
    conversations: [thread],
    messages: { [thread.id]: [local, gmail] },
    conversationID: thread.id,
    messageID: local.id,
    createdConversation: false,
    selfEmails: [ME],
  });
  assert.deepEqual(
    (cleaned.messages[thread.id] ?? []).map((message) => message.id),
    ["gmail-reply"],
  );
});

test("a swapped Gmail bubble keeps the local render key and Unsend id", () => {
  rememberSentSwaps([{ localID: "local-reply", gmailID: "gmail-reply" }]);
  assert.equal(sentMessageRenderKey("gmail-reply"), "local-reply");
  assert.equal(sentMessageRenderKey("local-reply"), "local-reply");
  assert.equal(queuedIDForMessage("gmail-reply", ["local-reply"]), "local-reply");
  assert.equal(queuedIDForMessage("gmail-reply", []), null);
});
