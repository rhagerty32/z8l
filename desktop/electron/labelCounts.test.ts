import assert from "node:assert/strict";
import test from "node:test";
import {
  accountUnreadFromCounts,
  labelCountsEqual,
  normalizeLabelCounts,
  shiftLabelCounts,
  sidebarLabelIds,
  type LabelCounts,
} from "./labelCounts.js";

const counts = (): LabelCounts => ({
  UNREAD: { threadsUnread: 10, threadsTotal: 10 },
  INBOX: { threadsUnread: 7, threadsTotal: 20 },
  SPAM: { threadsUnread: 1, threadsTotal: 4 },
  TRASH: { threadsUnread: 1, threadsTotal: 3 },
  DRAFT: { threadsUnread: 0, threadsTotal: 2 },
  CATEGORY_PERSONAL: { threadsUnread: 4, threadsTotal: 9 },
  CATEGORY_SOCIAL: { threadsUnread: 3, threadsTotal: 8 },
  Label_1: { threadsUnread: 2, threadsTotal: 5 },
});

const thread = {
  mailbox: "inbox",
  inboxTab: "primary",
  userLabelIDs: ["Label_1"],
  unread: true,
};

test("sidebar ids are the system labels plus the user's own", () => {
  assert.deepEqual(sidebarLabelIds(["Label_9", "INBOX", "nope"]), [
    "INBOX",
    "SENT",
    "DRAFT",
    "SPAM",
    "TRASH",
    "UNREAD",
    "CATEGORY_PERSONAL",
    "CATEGORY_SOCIAL",
    "CATEGORY_PROMOTIONS",
    "CATEGORY_UPDATES",
    "CATEGORY_FORUMS",
    "Label_9",
  ]);
});

test("reading, trashing, and filing a draft move only the labels that counted the thread", () => {
  const read = shiftLabelCounts(counts(), thread, { ...thread, unread: false });
  assert.equal(read.INBOX?.threadsUnread, 6);
  assert.equal(read.CATEGORY_PERSONAL?.threadsUnread, 3);
  assert.equal(read.Label_1?.threadsUnread, 1);
  assert.equal(read.UNREAD?.threadsUnread, 9);
  assert.equal(accountUnreadFromCounts(read), 7);

  const trashed = shiftLabelCounts(counts(), thread, { ...thread, mailbox: "trash", inboxTab: null });
  assert.equal(trashed.INBOX?.threadsUnread, 6);
  assert.equal(trashed.CATEGORY_PERSONAL?.threadsUnread, 3);
  assert.equal(trashed.TRASH?.threadsUnread, 2);
  assert.equal(trashed.Label_1?.threadsUnread, 2);
  assert.equal(accountUnreadFromCounts(trashed), 7);

  const drafted = shiftLabelCounts(counts(), { ...thread, mailbox: "drafts", inboxTab: null, unread: false, userLabelIDs: [] }, {
    mailbox: "archive",
    inboxTab: null,
    userLabelIDs: [],
    unread: false,
  });
  assert.equal(drafted.DRAFT?.threadsTotal, 1);
  assert.equal(drafted.UNREAD?.threadsUnread, 10);
});

test("label membership moves threadsTotal; trashing keeps it", () => {
  // Marking To do: the badge reads threadsTotal, so it moves on the toggle.
  const marked = shiftLabelCounts(counts(), { ...thread, userLabelIDs: [] }, thread);
  assert.equal(marked.Label_1?.threadsTotal, 6);
  assert.equal(marked.Label_1?.threadsUnread, 3);
  const unmarked = shiftLabelCounts(counts(), thread, { ...thread, userLabelIDs: [] });
  assert.equal(unmarked.Label_1?.threadsTotal, 4);
  assert.equal(unmarked.Label_1?.threadsUnread, 1);
  // Read state does not move a read thread's label total either way.
  const readMarked = shiftLabelCounts(
    counts(),
    { ...thread, unread: false, userLabelIDs: [] },
    { ...thread, unread: false },
  );
  assert.equal(readMarked.Label_1?.threadsTotal, 6);
  assert.equal(readMarked.Label_1?.threadsUnread, 2);
  // Trashing keeps the Gmail label, so its total stands.
  const trashed = shiftLabelCounts(counts(), thread, { ...thread, mailbox: "trash", inboxTab: null });
  assert.equal(trashed.Label_1?.threadsTotal, 5);
});

test("a count map round-trips and ignores junk", () => {
  const stored = normalizeLabelCounts(counts());
  assert.equal(labelCountsEqual(stored, counts()), true);
  assert.equal(normalizeLabelCounts({ INBOX: { threadsUnread: -1, threadsTotal: 1 } }), null);
  assert.equal(normalizeLabelCounts(null), null);
});
