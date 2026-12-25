import assert from "node:assert/strict";
import test from "node:test";
import {
  addedMessageIDs,
  mailWatchCatchUpMessageIDs,
  mailWatchExpiryPlan,
  mailWatchHistoryExpired,
  newestBannerIDs,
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

test("history 404 and 400 expire the quit-time cursor", () => {
  assert.equal(mailWatchHistoryExpired({ isNotFound: true, status: 404 }), true);
  assert.equal(mailWatchHistoryExpired({ status: 400 }), true);
  assert.equal(mailWatchHistoryExpired({ status: 503 }), false);
  assert.equal(mailWatchHistoryExpired(null), false);
});

test("history expiry catch-up posts banners when the watcher is allowed to, then reseeds", () => {
  assert.deepEqual(mailWatchExpiryPlan({ catchUpListed: true, postBanners: true }), {
    postCatchUpBanners: true,
    reseed: true,
  });
  assert.deepEqual(mailWatchExpiryPlan({ catchUpListed: true, postBanners: false }), {
    postCatchUpBanners: false,
    reseed: true,
  });
});

test("history expiry does not reseed when inbox catch-up cannot confirm", () => {
  assert.deepEqual(mailWatchExpiryPlan({ catchUpListed: false, postBanners: true }), {
    postCatchUpBanners: false,
    reseed: false,
  });
});

test("expiry catch-up keeps unread inbox mail and drops sent, spam, and hidden categories", () => {
  assert.deepEqual(
    mailWatchCatchUpMessageIDs(
      [
        { id: "m-new", labelIds: ["INBOX", "UNREAD"] },
        { id: "m-sent", labelIds: ["SENT"] },
        { id: "m-spam", labelIds: ["INBOX", "SPAM"] },
        { id: "m-updates", labelIds: ["INBOX", "UNREAD", "CATEGORY_UPDATES"] },
        { id: "m-new", labelIds: ["INBOX", "UNREAD"] },
      ],
      ["CATEGORY_UPDATES"],
    ),
    ["m-new"],
  );
});

test("only a live z8l window counts as the app being open", () => {
  assert.equal(uiProcessIsRunning("42", "/z8l.app/Contents/MacOS/Electron .", 99), true);
  assert.equal(uiProcessIsRunning("42", "/z8l.app/Contents/MacOS/Electron . --mailwatch", 99), false);
  assert.equal(uiProcessIsRunning("99", "/z8l.app/Contents/MacOS/Electron .", 99), false);
  assert.equal(uiProcessIsRunning("42", "/usr/bin/ssh", 99), false);
  assert.equal(uiProcessIsRunning("nope", "/z8l.app/Contents/MacOS/Electron", 99), false);
});

test("filter-archived and already-read mail do not banner", () => {
  assert.equal(shouldSkipLabels(["UNREAD", "Label_1"]), true, "no INBOX");
  assert.equal(shouldSkipLabels(["INBOX"]), true, "already read elsewhere");
  assert.equal(shouldSkipLabels(["INBOX", "UNREAD"]), false);
  assert.equal(shouldSkipLabels(undefined), true);
});

test("a burst banners newest first, and too-large history reseeds", () => {
  assert.deepEqual(newestBannerIDs(["a", "b", "c", "d"], 2), ["d", "c"]);
  assert.equal(mailWatchHistoryExpired({ name: "GmailHistoryTooLargeError" }), true);
});
