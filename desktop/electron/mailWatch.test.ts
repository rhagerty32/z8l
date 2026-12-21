import assert from "node:assert/strict";
import test from "node:test";
import {
  addedMessageIDs,
  parseFrom,
  parseMailWatchPrefs,
  senderMuted,
  shouldSkipLabels,
  remotePushCoversBanners,
  uiProcessIsRunning,
} from "./mailWatch.js";

test("a registered Apple push token covers quit-time banners", () => {
  assert.equal(remotePushCoversBanners("1"), true);
  assert.equal(remotePushCoversBanners("1\n"), true);
  assert.equal(remotePushCoversBanners(null), false);
  assert.equal(remotePushCoversBanners(""), false);
});

test("a fresh prefs file leaves the watcher on", () => {
  assert.equal(parseMailWatchPrefs(null).enabled, true);
  assert.equal(parseMailWatchPrefs({ enabled: false }).enabled, false);
});

test("sent, draft, spam, and trash are not banners", () => {
  assert.equal(shouldSkipLabels(["INBOX", "UNREAD"]), false);
  assert.equal(shouldSkipLabels(["SENT"]), true);
  assert.equal(shouldSkipLabels(["INBOX", "TRASH"]), true);
});

test("skipLabelIds still park a category when a caller asks, and unknown labels are dropped", () => {
  assert.equal(shouldSkipLabels(["INBOX", "UNREAD", "CATEGORY_UPDATES"], ["CATEGORY_UPDATES"]), true);
  assert.equal(shouldSkipLabels(["INBOX", "UNREAD", "CATEGORY_PERSONAL"], ["CATEGORY_UPDATES"]), false);
  assert.deepEqual(parseMailWatchPrefs({ skipLabelIds: ["CATEGORY_UPDATES", "INBOX"] }).skipLabelIds, ["CATEGORY_UPDATES"]);
  assert.deepEqual(parseMailWatchPrefs({ skipLabelIds: [] }).skipLabelIds, []);
});

test("added message ids are unique and in order", () => {
  assert.deepEqual(
    addedMessageIDs([
      { messagesAdded: [{ message: { id: "a" } }, { message: { id: "a" } }] },
      { messagesAdded: [{ message: { id: "b" } }] },
    ]),
    ["a", "b"],
  );
});

test("From headers split the name and address", () => {
  assert.deepEqual(parseFrom('"Ada Lovelace" <ada@example.com>'), { name: "Ada Lovelace", email: "ada@example.com" });
  assert.deepEqual(parseFrom("ada@example.com"), { name: "", email: "ada@example.com" });
});

test("muted senders and domains are skipped", () => {
  assert.equal(senderMuted("Ada@News.example", ["ada@news.example"]), true);
  assert.equal(senderMuted("a@news.example", ["@news.example"]), true);
  assert.equal(senderMuted("a@other.example", ["@news.example"]), false);
});

test("only a live z8l window counts as the app being open", () => {
  assert.equal(uiProcessIsRunning("42", "/z8l.app/Contents/MacOS/Electron .", 99), true);
  assert.equal(uiProcessIsRunning("42", "/z8l.app/Contents/MacOS/Electron . --mailwatch", 99), false);
  assert.equal(uiProcessIsRunning("99", "/z8l.app/Contents/MacOS/Electron .", 99), false);
  assert.equal(uiProcessIsRunning("42", "/usr/bin/ssh", 99), false);
  assert.equal(uiProcessIsRunning("nope", "/z8l.app/Contents/MacOS/Electron", 99), false);
});
