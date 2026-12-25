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

test("Inbox unread stays Primary unless hidden category tabs are folded in", () => {
  const withCategories: LabelCounts = {
    ...counts,
    CATEGORY_PERSONAL: { threadsUnread: 4, threadsTotal: 9 },
    CATEGORY_UPDATES: { threadsUnread: 5, threadsTotal: 12 },
    CATEGORY_PROMOTIONS: { threadsUnread: 2, threadsTotal: 8 },
    CATEGORY_FORUMS: { threadsUnread: 1, threadsTotal: 3 },
  };
  assert.equal(remoteInboxUnread(withCategories, []), 4);
  // Folded sum (4+5) double-counts overlap and exceeds the 8 unread inbox
  // threads that exist; the badge caps at INBOX.
  assert.equal(remoteInboxUnread(withCategories, ["updates"]), 8);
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

test("Primary badge survives categories-off and unlabeled inbox mail", () => {
  const off: LabelCounts = {
    INBOX: { threadsUnread: 7, threadsTotal: 20 },
    CATEGORY_PERSONAL: { threadsUnread: 0, threadsTotal: 0 },
    CATEGORY_SOCIAL: { threadsUnread: 0, threadsTotal: 0 },
    CATEGORY_PROMOTIONS: { threadsUnread: 0, threadsTotal: 0 },
    CATEGORY_UPDATES: { threadsUnread: 0, threadsTotal: 0 },
    CATEGORY_FORUMS: { threadsUnread: 0, threadsTotal: 0 },
  };
  assert.equal(remoteNavCount(off, { kind: "tab", tab: "primary" }), 7);
  assert.equal(remoteInboxUnread(off, []), 7);
  // Unlabeled unread on top of categorized mail still counts toward Primary.
  const mixed: LabelCounts = {
    ...off,
    INBOX: { threadsUnread: 10, threadsTotal: 30 },
    CATEGORY_PERSONAL: { threadsUnread: 4, threadsTotal: 9 },
    CATEGORY_UPDATES: { threadsUnread: 2, threadsTotal: 5 },
  };
  assert.equal(remoteNavCount(mixed, { kind: "tab", tab: "primary" }), 8);
});

test("Unread badge does not double-subtract spam+trash overlap", () => {
  const overlap: LabelCounts = {
    UNREAD: { threadsUnread: 10, threadsTotal: 10 },
    SPAM: { threadsUnread: 4, threadsTotal: 4 },
    TRASH: { threadsUnread: 4, threadsTotal: 4 },
    INBOX: { threadsUnread: 6, threadsTotal: 6 },
  };
  assert.equal(remoteNavCount(overlap, { kind: "unread" }), 6);
});
