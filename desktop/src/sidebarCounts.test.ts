import assert from "node:assert/strict";
import test from "node:test";
import { remoteInboxUnread, remoteNavCount, type LabelCounts } from "./sidebarCounts.ts";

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

test("Inbox unread adds hidden category tabs, or the whole mailbox when they are all off", () => {
  const withCategories: LabelCounts = {
    ...counts,
    CATEGORY_PERSONAL: { threadsUnread: 4, threadsTotal: 9 },
    CATEGORY_UPDATES: { threadsUnread: 5, threadsTotal: 12 },
    CATEGORY_PROMOTIONS: { threadsUnread: 2, threadsTotal: 8 },
    CATEGORY_FORUMS: { threadsUnread: 1, threadsTotal: 3 },
  };
  assert.equal(remoteInboxUnread(withCategories, []), 4);
  assert.equal(remoteInboxUnread(withCategories, ["updates"]), 9);
  assert.equal(remoteInboxUnread(withCategories, ["social", "promotions", "updates", "forums"]), 8);
  assert.equal(remoteInboxUnread(null, ["updates"]), null);
});

test("rows Gmail cannot count stay local", () => {
  assert.equal(remoteNavCount(counts, { kind: "mailbox", mailbox: "archive" }), null);
  assert.equal(remoteNavCount(counts, { kind: "z8l", bucket: "imbox" }), null);
  assert.equal(remoteNavCount(counts, { kind: "waiting" }), null);
  assert.equal(remoteNavCount(null, { kind: "tab", tab: "primary" }), null);
  assert.equal(remoteNavCount(counts, { kind: "label", id: "Label_missing" }), null);
});
