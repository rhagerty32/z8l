import assert from "node:assert/strict";
import test from "node:test";
import {
  compareImportantInbox,
  importantInboxBefore,
  shouldBannerImportant,
  usesImportantInboxSort,
  type ImportantSortRow,
} from "./inboxImportant.ts";

const timeOf = (row: ImportantSortRow) => Date.parse(row.lastMessageAt);

function row(partial: Partial<ImportantSortRow> & Pick<ImportantSortRow, "lastMessageAt">): ImportantSortRow {
  return {
    pinnedAt: null,
    unread: false,
    ...partial,
  };
}

test("pinned beats unread important", () => {
  const pinned = row({
    pinnedAt: "2026-12-01T00:00:00.000Z",
    unread: false,
    important: false,
    lastMessageAt: "2026-12-01T00:00:00.000Z",
  });
  const unreadImportant = row({
    unread: true,
    important: true,
    lastMessageAt: "2026-12-20T00:00:00.000Z",
  });
  assert.equal(importantInboxBefore(pinned, unreadImportant, timeOf), true);
  assert.equal(importantInboxBefore(unreadImportant, pinned, timeOf), false);
  assert.ok(compareImportantInbox(pinned, unreadImportant, timeOf) < 0);
  assert.ok(compareImportantInbox(unreadImportant, pinned, timeOf) > 0);
});

test("unread important beats newer unimportant", () => {
  const unreadImportant = row({
    unread: true,
    important: true,
    lastMessageAt: "2026-12-01T00:00:00.000Z",
  });
  const newerUnimportant = row({
    unread: true,
    important: false,
    lastMessageAt: "2026-12-20T00:00:00.000Z",
  });
  assert.equal(importantInboxBefore(unreadImportant, newerUnimportant, timeOf), true);
  assert.equal(importantInboxBefore(newerUnimportant, unreadImportant, timeOf), false);
  assert.ok(compareImportantInbox(unreadImportant, newerUnimportant, timeOf) < 0);
});

test("two unread important sort by time", () => {
  const older = row({
    unread: true,
    important: true,
    lastMessageAt: "2026-12-01T00:00:00.000Z",
  });
  const newer = row({
    unread: true,
    important: true,
    lastMessageAt: "2026-12-20T00:00:00.000Z",
  });
  assert.equal(importantInboxBefore(newer, older, timeOf), true);
  assert.equal(importantInboxBefore(older, newer, timeOf), false);
  assert.ok(compareImportantInbox(newer, older, timeOf) < 0);
  assert.ok(compareImportantInbox(older, newer, timeOf) > 0);
});

test("usesImportantInboxSort only for primary/imbox", () => {
  assert.equal(usesImportantInboxSort({ kind: "tab", tab: "primary" }), true);
  assert.equal(usesImportantInboxSort({ kind: "z8l", bucket: "imbox" }), true);
  assert.equal(usesImportantInboxSort({ kind: "tab", tab: "social" }), false);
  assert.equal(usesImportantInboxSort({ kind: "tab", tab: "promotions" }), false);
  assert.equal(usesImportantInboxSort({ kind: "z8l", bucket: "feed" }), false);
  assert.equal(usesImportantInboxSort({ kind: "z8l", bucket: "paperTrail" }), false);
  assert.equal(usesImportantInboxSort({ kind: "unread" }), false);
  assert.equal(usesImportantInboxSort({ kind: "mailbox" }), false);
});

test("shouldBannerImportant when important in inbox or mailbox omitted", () => {
  assert.equal(shouldBannerImportant({ important: true, mailbox: "inbox" }), true);
  assert.equal(shouldBannerImportant({ important: true }), true);
  assert.equal(shouldBannerImportant({ important: true, mailbox: "archive" }), false);
  assert.equal(shouldBannerImportant({ important: false, mailbox: "inbox" }), false);
  assert.equal(shouldBannerImportant({ mailbox: "inbox" }), false);
});
