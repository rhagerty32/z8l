import assert from "node:assert/strict";
import test from "node:test";
import { appBundleFromExecutable } from "./mailWatch.js";
import {
  NOTIFICATION_OPEN_DEDUPE_MS,
  NOTIFICATION_OPEN_MAX_AGE_MS,
  NotificationOpenRouter,
  notificationThreadRef,
  parseNotificationTarget,
  resolveNotificationTarget,
  type ConversationRef,
  type NotificationTarget,
} from "./notificationOpenRouter.js";

function harness(initial: ConversationRef[] = [], account: string | null = "ryan@spotparking.com") {
  const calls = {
    shown: 0,
    sent: [] as string[],
    loads: [] as NotificationTarget[],
  };
  const world = { now: 1_000_000, conversations: initial, account };
  const router = new NotificationOpenRouter({
    now: () => world.now,
    conversations: () => world.conversations,
    signedInAccount: () => world.account,
    ensureLoaded: (target) => calls.loads.push(target),
    showMainWindow: () => {
      calls.shown += 1;
    },
    sendOpen: (id) => calls.sent.push(id),
  });
  return { router, calls, world };
}

const inbox: ConversationRef = { id: "conv-1", gmailThreadID: "g1", accountID: "ryan@spotparking.com" };

test("click ids from every source parse to a target", () => {
  assert.deepEqual(parseNotificationTarget(" conv-1 "), { conversationID: "conv-1" });
  assert.deepEqual(parseNotificationTarget("z8l.mail.conv-1"), { conversationID: "conv-1" });
  assert.deepEqual(parseNotificationTarget("z8l.snooze.conv-1"), { conversationID: "conv-1" });
  assert.deepEqual(parseNotificationTarget("thread:g1"), { gmailThreadID: "g1" });
  assert.deepEqual(parseNotificationTarget("thread:Ryan@SpotParking.com:g1"), {
    gmailThreadID: "g1",
    account: "Ryan@SpotParking.com",
  });
  assert.deepEqual(parseNotificationTarget("z8l.mail.thread:a@b.co:g9"), { gmailThreadID: "g9", account: "a@b.co" });
  assert.equal(parseNotificationTarget("thread:"), null);
  assert.equal(parseNotificationTarget("thread:a@b.co:"), null);
  assert.equal(parseNotificationTarget("   "), null);
  assert.equal(parseNotificationTarget(undefined), null);
  assert.equal(notificationThreadRef("a@b.co", "g1"), "thread:a@b.co:g1");
  assert.equal(notificationThreadRef("", "g1"), "thread:g1");
});

test("a click is held until the main window's renderer is listening", () => {
  const { router, calls } = harness([inbox]);
  router.request("conv-1", "electron-click");
  assert.equal(calls.shown, 1, "z8l comes forward right away");
  assert.deepEqual(calls.sent, [], "nothing is sent to a window that is still loading");
  router.markRendererReady();
  assert.deepEqual(calls.sent, ["conv-1"]);
  router.acknowledge("conv-1");
  assert.equal(router.pendingConversation(), null);
  router.markRendererReady();
  assert.deepEqual(calls.sent, ["conv-1"], "an opened thread is not sent again");
});

test("a reload before the renderer opened the thread sends it again", () => {
  const { router, calls } = harness([inbox]);
  router.markRendererReady();
  router.request("conv-1");
  assert.deepEqual(calls.sent, ["conv-1"]);
  router.markRendererGone();
  router.markRendererReady();
  assert.deepEqual(calls.sent, ["conv-1", "conv-1"]);
  router.acknowledge("conv-1");
  assert.equal(router.pendingConversation(), null);
});

test("a thread that is not in the mailbox is fetched, then opened", () => {
  const { router, calls, world } = harness([]);
  router.markRendererReady();
  router.request("thread:ryan@spotparking.com:g1", "activation-file");
  assert.deepEqual(calls.loads, [{ gmailThreadID: "g1", account: "ryan@spotparking.com" }]);
  assert.deepEqual(calls.sent, []);
  router.mailboxChanged();
  assert.equal(calls.loads.length, 1, "fetched once per click");
  world.conversations = [{ id: "conv-old", gmailThreadID: "g1", accountID: "ryan@spotparking.com" }];
  router.mailboxChanged();
  assert.deepEqual(calls.sent, ["conv-old"]);
});

test("Apple push clicks resolve by Gmail thread id, matching the right account", () => {
  const conversations: ConversationRef[] = [
    { id: "other", gmailThreadID: "g1", accountID: "someone@else.com" },
    { id: "mine", gmailThreadID: "g1", accountID: "ryan@spotparking.com" },
  ];
  assert.equal(resolveNotificationTarget({ gmailThreadID: "g1", account: "RYAN@spotparking.com" }, conversations), "mine");
  assert.equal(resolveNotificationTarget({ gmailThreadID: "g1" }, conversations), "other");
  assert.equal(resolveNotificationTarget({ conversationID: "mine" }, conversations), "mine");
  assert.equal(resolveNotificationTarget({ conversationID: "gone", gmailThreadID: "g1" }, conversations), "other");
  assert.equal(resolveNotificationTarget({ gmailThreadID: "nope" }, conversations), null);
});

test("an address written in another case still opens the signed-in account's thread", () => {
  const { router, calls } = harness([inbox], "Ryan@SpotParking.com");
  router.markRendererReady();
  router.request("thread:ryan@SPOTPARKING.com:g1", "mailwatch");
  assert.deepEqual(calls.sent, ["conv-1"]);
});

test("after switching accounts, a banner for the old account only brings z8l forward", () => {
  const { router, calls } = harness([inbox], "new@account.com");
  router.markRendererReady();
  router.request("thread:ryan@spotparking.com:g1", "mailwatch");
  assert.equal(calls.shown, 1);
  assert.deepEqual(calls.sent, []);
  assert.deepEqual(calls.loads, [], "it never fetches another account's thread with this token");
  assert.equal(router.pendingConversation(), null);
});

test("the same click from two sources opens once", () => {
  const { router, calls, world } = harness([inbox]);
  router.markRendererReady();
  router.request("conv-1", "electron-click");
  router.request("conv-1", "activation-file");
  assert.deepEqual(calls.sent, ["conv-1"]);
  router.acknowledge("conv-1");
  world.now += 500;
  router.request("conv-1", "activation-file");
  assert.deepEqual(calls.sent, ["conv-1"]);
  world.now += NOTIFICATION_OPEN_DEDUPE_MS + 1;
  router.request("conv-1", "electron-click");
  assert.deepEqual(calls.sent, ["conv-1", "conv-1"], "a later click on the same thread opens it again");
});

test("a newer click replaces one still waiting", () => {
  const { router, calls, world } = harness([inbox]);
  router.request("thread:g-missing");
  world.conversations = [inbox, { id: "conv-2", gmailThreadID: "g2" }];
  router.request("conv-2");
  router.markRendererReady();
  assert.deepEqual(calls.sent, ["conv-2"]);
});

test("a click that never finds its thread expires", () => {
  const { router, calls, world } = harness([]);
  router.markRendererReady();
  router.request("conv-missing");
  world.now += NOTIFICATION_OPEN_MAX_AGE_MS + 1;
  world.conversations = [{ id: "conv-missing" }];
  router.mailboxChanged();
  assert.deepEqual(calls.sent, []);
  assert.equal(router.pendingConversation(), null);
});

test("an ack for a different thread does not drop the waiting one", () => {
  const { router, calls } = harness([inbox]);
  router.markRendererReady();
  router.request("conv-1");
  router.acknowledge("conv-9");
  assert.notEqual(router.pendingConversation(), null);
  assert.deepEqual(calls.sent, ["conv-1"]);
});

test("the quit-time watcher finds the app bundle it belongs to", () => {
  assert.equal(appBundleFromExecutable("/Applications/z8l.app/Contents/MacOS/z8l"), "/Applications/z8l.app");
  assert.equal(appBundleFromExecutable("/usr/local/bin/electron"), null);
});
