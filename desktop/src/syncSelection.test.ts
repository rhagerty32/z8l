import assert from "node:assert/strict";
import test from "node:test";
import { followSyncFocus, selectedIdAfterSync, syncMovedOpenThreadOffList } from "./syncSelection.ts";

test("an open thread stays when a sync drops it from the current list", () => {
  assert.equal(
    selectedIdAfterSync({
      openId: "replying",
      readingClosed: false,
      stillPresent: true,
      listedPick: "other-unread",
    }),
    "replying",
  );
});

test("a sync that archives the open thread leaves it", () => {
  assert.equal(
    syncMovedOpenThreadOffList({
      stillPresent: true,
      mailboxChanged: true,
      stillListed: false,
    }),
    true,
  );
  assert.equal(
    selectedIdAfterSync({
      openId: "archived",
      readingClosed: false,
      stillPresent: false,
      listedPick: "next",
    }),
    "next",
  );
});

test("a sync that only marks the open thread read keeps it", () => {
  assert.equal(
    syncMovedOpenThreadOffList({
      stillPresent: true,
      mailboxChanged: false,
      stillListed: false,
    }),
    false,
  );
});

test("a mailbox move that stays on the current list keeps the open thread", () => {
  assert.equal(
    syncMovedOpenThreadOffList({
      stillPresent: true,
      mailboxChanged: true,
      stillListed: true,
    }),
    false,
  );
});

test("a closed reading pane follows the list", () => {
  assert.equal(
    selectedIdAfterSync({
      openId: "replying",
      readingClosed: true,
      stillPresent: true,
      listedPick: "other-unread",
    }),
    "other-unread",
  );
});

test("a finished send does not replace a different email", () => {
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: "writing",
      readingClosed: false,
      composing: false,
      openStillPresent: true,
    }),
    false,
  );
});

test("a finished send does not close a new message", () => {
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: "sent",
      readingClosed: false,
      composing: true,
      openStillPresent: true,
    }),
    false,
  );
});

test("a finished send follows the thread that was on screen", () => {
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: "optimistic",
      readingClosed: false,
      composing: false,
      openStillPresent: false,
    }),
    true,
  );
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: "sent",
      readingClosed: false,
      composing: false,
      openStillPresent: true,
    }),
    true,
  );
});

test("a removed thread follows the list", () => {
  assert.equal(
    selectedIdAfterSync({
      openId: "gone",
      readingClosed: false,
      stillPresent: false,
      listedPick: "next",
    }),
    "next",
  );
});

test("an open Settings modal keeps the thread on screen", () => {
  assert.equal(
    selectedIdAfterSync({
      openId: "reading",
      readingClosed: false,
      stillPresent: true,
      listedPick: "other",
      modalOpen: true,
    }),
    "reading",
  );
  assert.equal(
    selectedIdAfterSync({
      openId: "reading",
      readingClosed: true,
      stillPresent: true,
      listedPick: "other",
      modalOpen: true,
    }),
    "reading",
  );
});

test("a finished send does not close Settings or navigate under a modal", () => {
  // Reply in the open thread, then open Settings during the queue window.
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: "sent",
      readingClosed: false,
      composing: false,
      openStillPresent: true,
      modalOpen: true,
    }),
    false,
  );
  // New message sent, reading pane closed, Settings open.
  assert.equal(
    followSyncFocus({
      focusId: "sent",
      openId: null,
      readingClosed: true,
      composing: false,
      openStillPresent: false,
      modalOpen: true,
    }),
    false,
  );
});
