import assert from "node:assert/strict";
import test from "node:test";
import { remoteNavCount, type LabelCounts } from "./sidebarCounts.ts";

const counts: LabelCounts = {
  UNREAD: { threadsUnread: 12, threadsTotal: 12 },
  SPAM: { threadsUnread: 2, threadsTotal: 4 },
  TRASH: { threadsUnread: 1, threadsTotal: 3 },
  INBOX: { threadsUnread: 8, threadsTotal: 30 },
  SENT: { threadsUnread: 1, threadsTotal: 40 },
  DRAFT: { threadsUnread: 0, threadsTotal: 5 },
  CATEGORY_SOCIAL: { threadsUnread: 6, threadsTotal: 10 },
  Label_9: { threadsUnread: 3, threadsTotal: 7 },
};

test("sidebar rows use Gmail's thread counts", () => {
  assert.equal(remoteNavCount(counts, { kind: "unread" }), 9);
  assert.equal(remoteNavCount(counts, { kind: "tab", tab: "social" }), 6);
  assert.equal(remoteNavCount(counts, { kind: "mailbox", mailbox: "drafts" }), 5);
  assert.equal(remoteNavCount(counts, { kind: "mailbox", mailbox: "sent" }), 1);
  assert.equal(remoteNavCount(counts, { kind: "mailbox", mailbox: "spam" }), 2);
  assert.equal(remoteNavCount(counts, { kind: "label", id: "Label_9" }), 3);
});

test("rows Gmail cannot count stay local", () => {
  assert.equal(remoteNavCount(counts, { kind: "mailbox", mailbox: "archive" }), null);
  assert.equal(remoteNavCount(counts, { kind: "z8l", bucket: "imbox" }), null);
  assert.equal(remoteNavCount(counts, { kind: "waiting" }), null);
  assert.equal(remoteNavCount(null, { kind: "tab", tab: "primary" }), null);
  assert.equal(remoteNavCount(counts, { kind: "label", id: "Label_missing" }), null);
});
