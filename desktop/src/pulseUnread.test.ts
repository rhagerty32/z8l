import assert from "node:assert/strict";
import test from "node:test";
import { pulseStops, pulseUnreadCount } from "./pulseUnread.ts";
import { remoteInboxUnread, remoteUnreadForNav, type LabelCounts } from "./sidebarCounts.ts";

test("the top total counts a thread in Inbox and To do once", () => {
  const total = pulseUnreadCount([
    { localIds: ["thread-a", "thread-b"], remoteUnread: 2, overlaps: false },
    { localIds: ["thread-a"], remoteUnread: 1, overlaps: true },
  ]);
  assert.equal(total, 2);
});

test("a hidden Updates row stays out, and Gmail's extra unread still counts", () => {
  const shown = pulseStops({
    sidebarItems: {},
    legacySentMailbox: true,
    labelsOpen: false,
    labelIds: ["Label_1"],
  });
  assert.ok(shown.some((stop) => stop.id === "view:updates"));
  assert.equal(shown.some((stop) => stop.id === "box:all"), false);
  assert.equal(shown.some((stop) => stop.id === "label:Label_1"), false);

  const hidden = pulseStops({
    sidebarItems: { "view:updates": false, "box:spam": false, "box:trash": false },
    legacySentMailbox: true,
    labelsOpen: true,
    labelIds: ["Label_1"],
  });
  assert.equal(hidden.some((stop) => stop.id === "view:updates"), false);
  assert.equal(hidden.some((stop) => stop.id === "box:spam"), false);
  assert.ok(hidden.some((stop) => stop.id === "label:Label_1" && stop.overlaps));

  const withUpdates = pulseUnreadCount([
    { localIds: [], remoteUnread: 13, overlaps: false },
    { localIds: [], remoteUnread: 25, overlaps: false },
    { localIds: [], remoteUnread: 5, overlaps: true },
  ]);
  const withoutUpdates = pulseUnreadCount([
    { localIds: [], remoteUnread: 13, overlaps: false },
    { localIds: [], remoteUnread: 5, overlaps: true },
  ]);
  assert.equal(withUpdates, 38);
  assert.equal(withoutUpdates, 13);
});

test("drafts add unread threads, not every draft", () => {
  const counts: LabelCounts = {
    DRAFT: { threadsUnread: 1, threadsTotal: 3 },
    CATEGORY_PERSONAL: { threadsUnread: 13, threadsTotal: 40 },
  };
  assert.equal(remoteUnreadForNav(counts, { kind: "mailbox", mailbox: "drafts" }), 1);
  assert.equal(remoteUnreadForNav(counts, { kind: "tab", tab: "primary" }), 13);
  assert.equal(remoteUnreadForNav(counts, { kind: "snoozed" }), null);
  const folded: LabelCounts = {
    ...counts,
    CATEGORY_UPDATES: { threadsUnread: 5, threadsTotal: 10 },
  };
  assert.equal(remoteInboxUnread(folded, []), 13);
  assert.equal(remoteInboxUnread(folded, ["updates"]), 18);
});
