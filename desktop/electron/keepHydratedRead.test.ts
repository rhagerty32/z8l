import assert from "node:assert/strict";
import test from "node:test";
import { keepHydratedRead, keepLocalMailbox, shouldKeepLocalMailbox } from "./keepHydratedRead.js";
import type { Conversation, Message } from "./types.js";

test("a thread fetch does not bring back a thread that was already marked read", () => {
  const conversation = { id: "healthcare", unread: true } as Conversation;
  const message = { id: "m1", unread: true } as Message;
  const kept = keepHydratedRead(
    { conversations: [conversation], messages: { healthcare: [message] }, people: [] },
    "healthcare",
  );
  assert.equal(kept.conversations[0]?.unread, false);
  assert.equal(kept.messages.healthcare?.[0]?.unread, false);
});

test("a thread fetch does not put an archived thread back in the inbox", () => {
  const conversation = { id: "c1", mailbox: "inbox", inboxTab: "primary" } as Conversation;
  const kept = keepLocalMailbox({ conversations: [conversation] }, "c1", "archive", null);
  assert.equal(kept.conversations[0]?.mailbox, "archive");
  assert.equal(kept.conversations[0]?.inboxTab, null);
});

test("keepLocalMailbox does not pin a restored Inbox thread back to Trash", () => {
  assert.equal(shouldKeepLocalMailbox("archive", "inbox"), true);
  assert.equal(shouldKeepLocalMailbox("spam", "inbox"), true);
  assert.equal(shouldKeepLocalMailbox("inbox", "inbox"), false);
  assert.equal(shouldKeepLocalMailbox("inbox", "archive"), false);
  assert.equal(shouldKeepLocalMailbox("trash", "inbox"), false);
  assert.equal(shouldKeepLocalMailbox("trash", "trash"), false);
  const conversation = { id: "c1", mailbox: "inbox", inboxTab: "primary" } as Conversation;
  assert.equal(shouldKeepLocalMailbox("trash", conversation.mailbox), false);
});
