import assert from "node:assert/strict";
import test from "node:test";
import {
  keptBannerTokens,
  leftBannerTokens,
  planMailBannerSync,
  staleDeliveredBannerIDs,
  type BannerConversation,
} from "./mailNotificationCenter.ts";

const unread = (id: string, over: Partial<BannerConversation> = {}): BannerConversation => ({
  id,
  unread: true,
  mailbox: "inbox",
  ...over,
});

test("a zero badge clears every mail banner", () => {
  const plan = planMailBannerSync({
    badgeCount: 0,
    conversations: [unread("a")],
    deliveredIDs: ["a", "b"],
  });
  assert.equal(plan.clearAll, true);
  assert.deepEqual(plan.dropIDs, []);
});

test("a read thread drops its banner and an unread thread keeps it", () => {
  const conversations = [unread("a"), unread("b", { unread: false })];
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["a", "b", "z8l.mail.b", "mystery"]), ["b"]);
  const plan = planMailBannerSync({
    badgeCount: 2,
    conversations,
    deliveredIDs: ["a", "b"],
    leftTokens: ["b"],
  });
  assert.equal(plan.clearAll, false);
  assert.deepEqual(plan.dropIDs, ["b"]);
});

test("trash and spam leave the badge, so their banners drop", () => {
  const conversations = [unread("trash-1", { mailbox: "trash" }), unread("spam-1", { mailbox: "spam" })];
  assert.deepEqual([...keptBannerTokens(conversations)], []);
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["trash-1", "spam-1"]), ["trash-1", "spam-1"]);
});

test("a banner matches the Gmail thread id when that is what Notification Center stored", () => {
  const conversations = [unread("local", { gmailThreadID: "gmail-1", unread: false })];
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["gmail-1"]), ["gmail-1"]);
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["thread:gmail-1"]), ["gmail-1"]);
});

test("a hidden Updates thread drops its banner while folding is off", () => {
  const conversations = [unread("park", { inboxTab: "updates" }), unread("person", { inboxTab: "primary" })];
  assert.deepEqual([...keptBannerTokens(conversations, ["updates"])], ["person"]);
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["park", "person"], ["updates"]), ["park"]);
});

test("a hidden Updates thread keeps its banner when folding is on", () => {
  const conversations = [unread("park", { inboxTab: "updates" }), unread("person", { inboxTab: "primary" })];
  const keep = [...keptBannerTokens(conversations, [])];
  assert.equal(keep.includes("park"), true);
  assert.equal(keep.includes("person"), true);
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["park", "person"], []), []);
});

test("an unread archive thread stays, because the dock badge still counts it", () => {
  const conversations = [unread("arc", { mailbox: "archive" })];
  assert.equal(keptBannerTokens(conversations).has("arc"), true);
  assert.deepEqual(staleDeliveredBannerIDs(conversations, ["arc"]), []);
});

test("left tokens are the threads that were unread and are not unread now", () => {
  const previous = new Set(["a", "b"]);
  assert.deepEqual(leftBannerTokens(previous, new Set(["b"])), ["a"]);
  assert.deepEqual(leftBannerTokens(null, new Set(["b"])), []);
});
