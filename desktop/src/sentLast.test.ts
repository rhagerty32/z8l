import assert from "node:assert/strict";
import { test } from "node:test";
import { selfEmailSet } from "./person.ts";
import { conversationSentLast, newestRealMessage, sentLastFromMessages } from "./sentLast.ts";
import {
  ROW_LAYOUT_PRESETS,
  itemVisible,
  layoutRowHeight,
  moveRowItem,
  normalizeThreadRowLayout,
} from "./threadRowLayout.ts";
import type { Message } from "./types.ts";

const account = { email: "ryan@example.com", selfEmails: ["ryan@spotparking.com", "hello@z8l.email"] };
const self = selfEmailSet(account, "ryan.d.hagerty@gmail.com");

function msg(partial: Partial<Message> & Pick<Message, "id" | "from">): Message {
  return {
    conversationID: "c",
    sentAt: "2027-01-01T00:00:00.000Z",
    body: "hi",
    recipientEmails: [],
    attachments: [],
    ...partial,
  };
}

const inbound = msg({ id: "1", from: "dean@example.com" });
const mine = msg({ id: "2", from: "ryan@example.com" });

test("marker shows when the newest message is from the account", () => {
  assert.equal(sentLastFromMessages([inbound, mine], self), true);
  assert.equal(sentLastFromMessages([mine, inbound], self), false);
  assert.equal(sentLastFromMessages([], self), false);
  assert.equal(sentLastFromMessages([inbound], self), false);
});

test("send-as aliases and the signed-in Google address count as you", () => {
  for (const from of ["ryan@spotparking.com", "Hello@Z8L.email", "ryan.d.hagerty@gmail.com", " RYAN@example.com "]) {
    assert.equal(sentLastFromMessages([inbound, msg({ id: "x", from })], self), true, from);
  }
  // Gmail's SENT label covers an alias the account has not fetched yet.
  assert.equal(sentLastFromMessages([inbound, msg({ id: "x", from: "alias@unknown.example", fromSelf: true })], self), true);
  assert.equal(sentLastFromMessages([inbound, msg({ id: "x", from: "ryan@other.example" })], self), false);
});

test("drafts and scheduled-unsent messages never trigger or clear the marker", () => {
  const draft = msg({ id: "d", from: "ryan@example.com", isDraft: true });
  const scheduled = msg({ id: "s", from: "ryan@example.com", isDraft: true, scheduledAt: "2027-01-02T00:00:00.000Z", scheduleId: "s1" });
  // A draft on top of an inbound thread is not "sent last".
  assert.equal(sentLastFromMessages([inbound, draft], self), false);
  assert.equal(sentLastFromMessages([inbound, scheduled], self), false);
  // Nor does a draft hide that you already sent last.
  assert.equal(sentLastFromMessages([inbound, mine, draft], self), true);
  assert.equal(sentLastFromMessages([mine, scheduled], self), true);
  // Only drafts: nothing sent at all.
  assert.equal(sentLastFromMessages([draft], self), false);
  assert.equal(newestRealMessage([draft, scheduled]), undefined);
});

test("a bare reaction neither sets nor clears the marker", () => {
  const reaction = msg({ id: "r", from: "dean@example.com", reaction: { emoji: "👍", to: "<x>" } });
  assert.equal(sentLastFromMessages([mine, reaction], self), true);
  const myReaction = msg({ id: "r2", from: "ryan@example.com", reaction: { emoji: "👍", to: "<x>" } });
  assert.equal(sentLastFromMessages([inbound, myReaction], self), false);
});

test("marker transitions live: send sets it, a new arrival clears it", () => {
  let thread: Message[] = [inbound];
  assert.equal(conversationSentLast({}, thread, self), false);
  thread = [...thread, mine];
  assert.equal(conversationSentLast({}, thread, self), true);
  thread = [...thread, msg({ id: "3", from: "dean@example.com" })];
  assert.equal(conversationSentLast({}, thread, self), false);
  thread = [...thread, msg({ id: "4", from: "hello@z8l.email" })];
  assert.equal(conversationSentLast({}, thread, self), true);
});

test("unloaded rows use the face stamp, aliases included", () => {
  assert.equal(conversationSentLast({ lastRealFrom: "ryan@spotparking.com" }, undefined, self), true);
  assert.equal(conversationSentLast({ lastRealFrom: "dean@example.com" }, undefined, self), false);
  assert.equal(conversationSentLast({ lastRealFrom: "alias@unknown.example", lastRealFromSelf: true }, undefined, self), true);
  // Stamp present but empty: no real message, even if lastFrom names you (a draft).
  assert.equal(conversationSentLast({ lastRealFrom: "", lastFrom: "ryan@example.com", hasDraft: true }, undefined, self), false);
  // Loaded messages beat a stale stamp.
  assert.equal(conversationSentLast({ lastRealFrom: "dean@example.com" }, [mine], self), true);
});

test("older caches without the stamp fall back to lastFrom only when unambiguous", () => {
  assert.equal(conversationSentLast({ lastFrom: "ryan@example.com" }, undefined, self), true);
  assert.equal(conversationSentLast({ lastFrom: "dean@example.com" }, undefined, self), false);
  // lastFrom may name the draft/queued send itself, so it cannot be trusted then.
  assert.equal(conversationSentLast({ lastFrom: "ryan@example.com", hasDraft: true }, undefined, self), false);
  assert.equal(conversationSentLast({ lastFrom: "ryan@example.com", hasScheduled: true }, undefined, self), false);
  assert.equal(conversationSentLast({}, undefined, self), false);
});

test("every preset shows the marker and row height does not depend on it", () => {
  for (const [name, layout] of Object.entries(ROW_LAYOUT_PRESETS)) {
    assert.equal(itemVisible(layout, "sentLast"), true, name);
    const lane = (["top", "middle", "bottom"] as const).find((l) => layout[l].includes("sentLast"))!;
    const hidden = moveRowItem(layout, lane, layout[lane].indexOf("sentLast"), "hidden", 0).layout;
    assert.equal(itemVisible(hidden, "sentLast"), false, name);
    for (const density of ["compact", "default", "comfy"] as const) {
      assert.equal(layoutRowHeight(hidden, density), layoutRowHeight(layout, density), `${name}/${density}`);
    }
  }
});

test("a stored layout from before the marker gains it visible; hiding it sticks", () => {
  const legacy = normalizeThreadRowLayout({
    top: ["unreadDot", "sender:name", "spacer", "time"],
    middle: ["subject:truncate", "preview:1", "labels:chips", "todoRing", "attachmentCount", "replyCount"],
    bottom: [],
    hidden: ["avatar", "pinned", "muted"],
  });
  assert.equal(itemVisible(legacy, "sentLast"), true);
  assert.equal(legacy.middle.at(-1), "sentLast");

  const noCounts = normalizeThreadRowLayout({ top: ["sender:name", "spacer", "time"], hidden: ["subject:truncate"] });
  assert.deepEqual(noCounts.top, ["sender:name", "sentLast", "spacer", "time"]);

  const hidden = normalizeThreadRowLayout({
    top: ["sender:name", "spacer", "time"],
    middle: ["subject:truncate"],
    hidden: ["sentLast"],
  });
  assert.equal(itemVisible(hidden, "sentLast"), false);
});
