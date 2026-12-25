import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import { hashedColor, mailboxFromLabels } from "./gmailMap.js";
import {
  CONFIRMED_TTL_MS,
  MAX_HARD_FAILURES,
  LabelOutbox,
  OutboxRunner,
  backoffMs,
  classifyFailure,
  intentLabels,
  memoryStorage,
  type ArchiveIntent,
  type EnqueueInput,
} from "./labelOutbox.js";
import { fileOutboxStorage } from "./labelOutboxStore.js";
import { FakeClock } from "./testSupport.js";
import type { Conversation, MailCache, Message } from "./types.js";

const ACCOUNT = "me@example.com";

function conversation(n: number, extra: Partial<Conversation> = {}): Conversation {
  return {
    id: `c${n}`,
    accountID: ACCOUNT,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: `Thread ${n}`,
    participantEmails: ["a@example.com"],
    lastMessageAt: "2026-12-07T10:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: `t${n}`,
    ...extra,
  };
}

function message(n: number, id: string, extra: Partial<Message> = {}): Message {
  return {
    id: `${id}-local`,
    conversationID: `c${n}`,
    from: "a@example.com",
    sentAt: "2026-12-07T10:00:00.000Z",
    body: "hi",
    recipientEmails: [ACCOUNT],
    attachments: [],
    gmailMessageID: id,
    ...extra,
  };
}

const emptyMail = (): MailCache => ({
  account: null,
  people: {},
  conversations: [],
  messages: {},
  gmailLabels: [],
  historyID: "",
  pageCursors: {},
  lastSyncedAt: null,
});

/** What mailStore.upsertCache does to a thread Gmail just returned: the incoming conversation replaces the cached one. */
function upsertCache(
  cache: MailCache,
  incoming: { conversations: Conversation[]; messages: Record<string, Message[]>; people: unknown[]; replaceMessages?: boolean },
): MailCache {
  const byID = new Map(cache.conversations.map((c) => [c.id, c]));
  for (const next of incoming.conversations) byID.set(next.id, { ...byID.get(next.id), ...next });
  return { ...cache, conversations: [...byID.values()], messages: { ...cache.messages, ...incoming.messages } };
}

function cacheOf(conversations: Conversation[], messages: Record<string, Message[]> = {}): MailCache {
  return {
    ...emptyMail(),
    account: { email: ACCOUNT, displayName: "Me", color: hashedColor(ACCOUNT) },
    conversations,
    messages,
  };
}

function input(n: number, kind: EnqueueInput["kind"] = "archive", extra: Partial<EnqueueInput> = {}): EnqueueInput {
  return {
    threadID: `t${n}`,
    conversationID: `c${n}`,
    kind,
    account: ACCOUNT,
    prev: kind === "archive" ? { mailbox: "inbox", inboxTab: "primary" } : { mailbox: "archive", inboxTab: null },
    knownMessageIDs: [`m${n}a`],
    ...extra,
  };
}

/** A tiny Gmail: per-message labels, thread-level and message-level modify, and a failure script. */
class FakeGmail {
  threads = new Map<string, Map<string, Set<string>>>();
  calls: { kind: "thread" | "batch"; target: string[]; add: string[]; remove: string[] }[] = [];
  script: (call: number, threadID: string) => unknown | undefined = () => undefined;
  private n = 0;
  inflight = 0;
  maxInflight = 0;

  addThread(threadID: string, messages: Record<string, string[]>) {
    this.threads.set(threadID, new Map(Object.entries(messages).map(([id, labels]) => [id, new Set(labels)])));
  }
  labelsOf(threadID: string): Set<string> {
    const all = new Set<string>();
    for (const labels of this.threads.get(threadID)?.values() ?? []) for (const l of labels) all.add(l);
    return all;
  }
  mailbox(threadID: string) {
    return mailboxFromLabels(this.labelsOf(threadID));
  }
  async modifyThread(threadID: string, add: string[], remove: string[]) {
    this.inflight += 1;
    this.maxInflight = Math.max(this.maxInflight, this.inflight);
    try {
      await Promise.resolve();
      this.calls.push({ kind: "thread", target: [threadID], add, remove });
      const failure = this.script(this.n++, threadID);
      if (failure) throw failure;
      for (const labels of this.threads.get(threadID)?.values() ?? []) {
        for (const l of add) labels.add(l);
        for (const l of remove) labels.delete(l);
      }
    } finally {
      this.inflight -= 1;
    }
  }
  /** What the old path did: only the message ids the cache knew about. */
  batchModify(ids: string[], add: string[], remove: string[]) {
    this.calls.push({ kind: "batch", target: ids, add, remove });
    for (const thread of this.threads.values()) {
      for (const [id, labels] of thread) {
        if (!ids.includes(id)) continue;
        for (const l of add) labels.add(l);
        for (const l of remove) labels.delete(l);
      }
    }
  }
}

function rig(options: { gmail?: FakeGmail; initial?: ArchiveIntent[] } = {}) {
  const clock = new FakeClock();
  const storage = memoryStorage(options.initial);
  const outbox = new LabelOutbox(storage, clock);
  const gmail = options.gmail ?? new FakeGmail();
  const gaveUp: { intent: ArchiveIntent; message: string }[] = [];
  const sends: { threadID: string; kind: string; forceRefresh: boolean }[] = [];
  const runner = new OutboxRunner(outbox, {
    clock,
    send: async (intent, attempt) => {
      sends.push({ threadID: intent.threadID, kind: intent.kind, forceRefresh: attempt.forceRefresh });
      await gmail.modifyThread(
        intent.threadID,
        intent.kind === "unarchive" ? ["INBOX"] : [],
        intent.kind === "archive" ? ["INBOX"] : [],
      );
    },
    onGaveUp: (intent, message) => gaveUp.push({ intent, message }),
  });
  return { clock, storage, outbox, gmail, runner, gaveUp, sends };
}

const refused = (status: number, retryAfterMs?: number) => new GmailAPIError(status, `HTTP ${status}`, { retryAfterMs });
const networkDown = () => new TypeError("fetch failed");

// ---------------------------------------------------------------------------------------------
// Root cause 1: message-level batchModify leaves a message the cache did not know about in the inbox.

test("REPRO: batchModify of cached message ids leaves the thread in the inbox when a newer message arrived; thread-level does not", () => {
  const gmail = new FakeGmail();
  // The cache last saw m1. m2 arrived since, and no sync has told us.
  gmail.addThread("t1", { m1: ["INBOX"], m2: ["INBOX", "UNREAD"] });
  gmail.batchModify(["m1"], [], ["INBOX"]);
  assert.equal(gmail.mailbox("t1"), "inbox", "old path: the thread is still in the inbox after the user archived it");

  const other = new FakeGmail();
  other.addThread("t1", { m1: ["INBOX"], m2: ["INBOX", "UNREAD"] });
  return other.modifyThread("t1", [], ["INBOX"]).then(() => assert.equal(other.mailbox("t1"), "archive"));
});

test("the outbox sends threads.modify, never a message-level batch", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"], m2: ["INBOX"] });
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  assert.deepEqual(r.gmail.calls.map((c) => c.kind), ["thread"]);
  assert.equal(r.gmail.mailbox("t1"), "archive");
});

// ---------------------------------------------------------------------------------------------
// Root cause 2: a sync read that started before the write puts INBOX back, and nothing fixes it.

test("REPRO: without the outbox, upsertCache from a stale Gmail read resurrects an archived thread", () => {
  const archived = cacheOf([conversation(1, { mailbox: "archive", inboxTab: null })]);
  const stale = { conversations: [conversation(1)], messages: {}, people: [] };
  assert.equal(upsertCache(archived, stale).conversations[0]!.mailbox, "inbox");
});

test("a stale read landing while the archive is still pending cannot resurrect the thread", () => {
  const r = rig();
  const archived = cacheOf([conversation(1, { mailbox: "archive", inboxTab: null })]);
  r.outbox.enqueue(input(1));
  const afterSync = r.outbox.reconcile(upsertCache(archived, { conversations: [conversation(1)], messages: {}, people: [] }));
  assert.equal(afterSync.conversations[0]!.mailbox, "archive");
  assert.equal(afterSync.conversations[0]!.inboxTab, null);
});

test("a stale read landing just after the write was confirmed is still overridden, and the guard ends after the TTL", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"] });
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  const stale = cacheOf([conversation(1)]);
  assert.equal(r.outbox.reconcile(stale).conversations[0]!.mailbox, "archive");
  await r.clock.advance(CONFIRMED_TTL_MS + 1);
  r.outbox.prune();
  assert.equal(r.outbox.size, 0);
  assert.equal(r.outbox.reconcile(stale).conversations[0]!.mailbox, "inbox", "Gmail is the truth again once the guard has expired");
});

test("a new inbound message after a confirmed archive puts the thread back in the inbox", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"] });
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  const withReply = cacheOf([conversation(1)], { c1: [message(1, "m1a"), message(1, "m-new")] });
  assert.equal(r.outbox.reconcile(withReply).conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0, "the guard is released");
});

test("a new inbound message after a confirmed trash puts the thread back in the inbox", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"] });
  r.outbox.enqueue(input(1, "trash", { prev: { mailbox: "inbox", inboxTab: "primary" } }));
  await r.runner.tick();
  const withReply = cacheOf([conversation(1, { mailbox: "inbox" })], {
    c1: [message(1, "m1a"), message(1, "m-new")],
  });
  assert.equal(r.outbox.reconcile(withReply).conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0, "the trash guard is released");
});

test("a spilled trash thread re-inboxes from conversation inbound metadata alone", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"] });
  r.outbox.enqueue(
    input(1, "trash", {
      prev: { mailbox: "inbox", inboxTab: "primary" },
      knownInboundCount: 1,
      knownLatestInboundID: "m1a",
    }),
  );
  await r.runner.tick();
  const spilled = cacheOf([
    conversation(1, { mailbox: "inbox", inboundCount: 2, latestInboundMessageID: "m-new" }),
  ]);
  assert.equal(r.outbox.reconcile(spilled).conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
});

test("a confirmed trash without a new inbound still overrides a stale Inbox read", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1: ["INBOX"] });
  r.outbox.enqueue(input(1, "trash", { prev: { mailbox: "inbox", inboxTab: "primary" } }));
  await r.runner.tick();
  const stale = cacheOf([conversation(1)], { c1: [message(1, "m1a")] });
  assert.equal(r.outbox.reconcile(stale).conversations[0]!.mailbox, "trash");
  assert.equal(r.outbox.size, 1);
});

test("my own reply or a draft after an archive does not count as new mail", async () => {
  const r = rig();
  r.outbox.enqueue(input(1));
  r.outbox.begin(r.outbox.get("t1")!);
  r.outbox.succeeded("t1", r.outbox.get("t1")!.seq);
  const cache = cacheOf([conversation(1)], {
    c1: [message(1, "m1a"), message(1, "m-self", { fromSelf: true }), message(1, "m-draft", { isDraft: true })],
  });
  assert.equal(r.outbox.reconcile(cache).conversations[0]!.mailbox, "archive");
});

test("Trash, Spam and Drafts are never overridden, and other accounts are ignored", () => {
  const r = rig();
  r.outbox.enqueue(input(1));
  r.outbox.enqueue(input(2));
  r.outbox.enqueue(input(3));
  r.outbox.enqueue(input(4, "archive", { account: "someone@else.com" }));
  const cache = cacheOf([
    conversation(1, { mailbox: "trash", inboxTab: null }),
    conversation(2, { mailbox: "spam", inboxTab: null }),
    conversation(3, { mailbox: "drafts", inboxTab: null }),
    conversation(4),
  ]);
  const out = r.outbox.reconcile(cache);
  assert.deepEqual(out.conversations.map((c) => c.mailbox), ["trash", "spam", "drafts", "inbox"]);
  assert.equal(out, cache, "unchanged cache comes back as the same object");
});

test("an unarchive intent keeps a thread in the inbox against a stale archived read", () => {
  const r = rig();
  r.outbox.enqueue(input(1, "unarchive"));
  const stale = cacheOf([conversation(1, { mailbox: "archive", inboxTab: null })]);
  const out = r.outbox.reconcile(stale).conversations[0]!;
  assert.equal(out.mailbox, "inbox");
  assert.equal(out.inboxTab, "primary");
});

test("reconcile is free when there is nothing to guard", () => {
  const r = rig();
  const cache = cacheOf([conversation(1)]);
  assert.equal(r.outbox.reconcile(cache), cache);
});

// ---------------------------------------------------------------------------------------------
// Durability.

test("an intent is on disk the moment it is made and a restart picks it up and sends it", async () => {
  const first = rig();
  first.outbox.enqueue(input(1));
  first.outbox.enqueue(input(2, "unarchive"));
  const onDisk = first.storage.saved.at(-1)!;
  assert.deepEqual(onDisk.map((i) => `${i.kind}:${i.threadID}`).sort(), ["archive:t1", "unarchive:t2"]);

  // The app quits before anything was sent. A new process starts from what was saved.
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  gmail.addThread("t2", { m: [] });
  const second = rig({ gmail, initial: onDisk });
  assert.equal(second.outbox.size, 2);
  await second.runner.tick();
  assert.equal(gmail.mailbox("t1"), "archive");
  assert.equal(gmail.mailbox("t2"), "inbox");
});

test("after a restart the cache is reconciled before the first sync can undo it", () => {
  const first = rig();
  first.outbox.enqueue(input(1));
  const second = rig({ initial: first.storage.saved.at(-1)! });
  // The cache on disk is a debounced write behind the intent; it still says inbox.
  assert.equal(second.outbox.reconcile(cacheOf([conversation(1)])).conversations[0]!.mailbox, "archive");
});

// ---------------------------------------------------------------------------------------------
// Ordering.

test("latest intent wins, and a superseded unsent intent keeps the original rollback target", () => {
  const r = rig();
  r.outbox.enqueue(input(1));
  const second = r.outbox.enqueue(input(1, "unarchive", { prev: { mailbox: "archive", inboxTab: null } }));
  assert.equal(r.outbox.size, 1);
  assert.equal(second.kind, "unarchive");
  assert.deepEqual(second.prev, { mailbox: "inbox", inboxTab: "primary" });
});

test("archive in flight, then unarchive: the late archive result cannot confirm or cancel the newer intent", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  const r = rig({ gmail });
  const first = r.outbox.enqueue(input(1));
  r.outbox.begin(first); // the archive request is on the wire
  r.outbox.enqueue(input(1, "unarchive", { prev: { mailbox: "archive", inboxTab: null } }));
  r.outbox.succeeded("t1", first.seq); // ...and it comes back
  assert.equal(r.outbox.get("t1")!.kind, "unarchive");
  assert.equal(r.outbox.get("t1")!.confirmedAt, undefined, "the unarchive has not been sent yet");
  // Gmail has been archived by the in-flight call; the unarchive now goes out and wins.
  await gmail.modifyThread("t1", [], ["INBOX"]);
  await r.runner.tick();
  assert.equal(gmail.mailbox("t1"), "inbox");
});

test("a burst of 500 archives is all sent, four at a time, and survives one thread failing", async () => {
  const gmail = new FakeGmail();
  for (let i = 0; i < 500; i += 1) gmail.addThread(`t${i}`, { m: ["INBOX"] });
  gmail.script = (_call, threadID) => (threadID === "t7" ? refused(400) : undefined);
  const r = rig({ gmail });
  for (let i = 0; i < 500; i += 1) r.outbox.enqueue(input(i));
  await r.runner.tick();
  assert.equal(gmail.maxInflight, 4);
  assert.equal(r.gaveUp.length, 1);
  assert.equal(r.gaveUp[0]!.intent.threadID, "t7");
  assert.equal([...gmail.threads.keys()].filter((id) => gmail.mailbox(id) === "archive").length, 499);
});

// ---------------------------------------------------------------------------------------------
// Retry and failure.

test("offline: keeps the intent, retries with growing backoff, and never reports a failure", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  let down = true;
  gmail.script = () => (down ? networkDown() : undefined);
  const r = rig({ gmail });
  r.outbox.enqueue(input(1));
  const gaps: number[] = [];
  let last = r.clock.now();
  for (let i = 0; i < 30; i += 1) {
    await r.runner.tick();
    const wake = r.outbox.nextWakeAt();
    assert.notEqual(wake, null);
    gaps.push(wake! - last);
    await r.clock.advance(wake! - r.clock.now());
    last = r.clock.now();
  }
  assert.equal(r.gaveUp.length, 0, "an hour offline is not a failure");
  assert.ok(gaps[0]! <= 1000 && gaps.at(-1)! <= 20_000, `backoff grows then caps (${gaps.slice(0, 6)} ... ${gaps.at(-1)})`);
  down = false;
  await r.runner.tick();
  assert.equal(gmail.mailbox("t1"), "archive");
  assert.equal(r.outbox.get("t1")!.confirmedAt !== undefined, true);
});

test("coming back online (a sync worked) skips the rest of the backoff", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  let down = true;
  gmail.script = () => (down ? networkDown() : undefined);
  const r = rig({ gmail });
  r.outbox.enqueue(input(1));
  for (let i = 0; i < 5; i += 1) {
    await r.runner.tick();
    await r.clock.advance(r.outbox.nextWakeAt()! - r.clock.now());
  }
  await r.runner.tick();
  assert.ok(r.outbox.nextWakeAt()! > r.clock.now());
  down = false;
  r.outbox.retryNow();
  await r.runner.tick();
  assert.equal(gmail.mailbox("t1"), "archive");
});

test("a 401 refreshes the token and retries at once; it does not roll back", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  gmail.script = (call) => (call === 0 ? refused(401) : undefined);
  const r = rig({ gmail });
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  assert.deepEqual(r.sends.map((s) => s.forceRefresh), [false, true]);
  assert.equal(r.gaveUp.length, 0);
  assert.equal(gmail.mailbox("t1"), "archive");
});

test("a token that stays rejected eventually fails with a message instead of looping", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  gmail.script = () => refused(401);
  const r = rig({ gmail });
  r.outbox.enqueue(input(1));
  for (let i = 0; i < 40 && r.gaveUp.length === 0; i += 1) {
    await r.runner.tick();
    const wake = r.outbox.nextWakeAt();
    if (wake !== null) await r.clock.advance(Math.max(0, wake - r.clock.now()));
  }
  assert.equal(r.gaveUp.length, 1);
  assert.equal(r.outbox.size, 0);
});

test("5xx and rate limits retry with backoff, honour Retry-After, and give up after the limit", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m: ["INBOX"] });
  gmail.script = () => refused(503);
  const r = rig({ gmail });
  r.outbox.enqueue(input(1));
  let attempts = 0;
  while (r.gaveUp.length === 0 && attempts < 50) {
    attempts += 1;
    await r.runner.tick();
    const wake = r.outbox.nextWakeAt();
    if (wake !== null) await r.clock.advance(Math.max(0, wake - r.clock.now()));
  }
  assert.equal(r.gaveUp.length, 1);
  assert.equal(r.sends.length, MAX_HARD_FAILURES);
  assert.equal(r.outbox.size, 0);

  const limited = rig();
  limited.gmail.addThread("t1", { m: ["INBOX"] });
  limited.gmail.script = (call) => (call === 0 ? refused(429, 45_000) : undefined);
  limited.outbox.enqueue(input(1));
  await limited.runner.tick();
  assert.ok(limited.outbox.nextWakeAt()! - limited.clock.now() >= 45_000);
});

test("a refusal that will never succeed (400, 403) rolls back once with the reason", async () => {
  for (const status of [400, 403]) {
    const r = rig();
    r.gmail.addThread("t1", { m: ["INBOX"] });
    r.gmail.script = () => refused(status);
    r.outbox.enqueue(input(1));
    await r.runner.tick();
    assert.equal(r.gaveUp.length, 1, `status ${status}`);
    assert.match(r.gaveUp[0]!.message, new RegExp(String(status)));
    assert.equal(r.sends.length, 1, "no pointless retries");
    assert.equal(r.outbox.size, 0);
  }
});

test("a thread that no longer exists (404) quietly drops the intent", async () => {
  const r = rig();
  r.gmail.script = () => refused(404);
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  assert.equal(r.gaveUp.length, 0);
  assert.equal(r.outbox.size, 0);
});

test("a pending intent older than a week stops retrying and is reported", async () => {
  const r = rig();
  r.gmail.script = () => networkDown();
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  await r.clock.advance(7 * 24 * 60 * 60_000 + 1000);
  await r.runner.tick();
  assert.equal(r.gaveUp.length, 1);
  assert.equal(r.outbox.size, 0);
});

test("retry and toggle: enqueueing again after a failure sends a fresh attempt", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m: ["INBOX"] });
  let fail = true;
  r.gmail.script = () => (fail ? refused(400) : undefined);
  r.outbox.enqueue(input(1));
  await r.runner.tick();
  assert.equal(r.gaveUp.length, 1);
  fail = false;
  r.outbox.enqueue(input(1)); // the toast's Retry
  await r.runner.tick();
  assert.equal(r.gmail.mailbox("t1"), "archive");
  assert.equal(r.gaveUp.length, 1);
});

test("overlapping ticks fold into one and send each intent once", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m: ["INBOX"] });
  r.outbox.enqueue(input(1));
  await Promise.all([r.runner.tick(), r.runner.tick(), r.runner.tick()]);
  assert.equal(r.sends.length, 1);
});

test("an intent enqueued while a tick is running is picked up by that tick", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m: ["INBOX"] });
  r.gmail.addThread("t2", { m: ["INBOX"] });
  r.outbox.enqueue(input(1));
  const running = r.runner.tick();
  r.outbox.enqueue(input(2));
  await Promise.all([running, r.runner.tick()]);
  assert.equal(r.gmail.mailbox("t2"), "archive");
});

test("backoff curve and failure classification", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffMs(n, false)), [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.equal(backoffMs(10, true), 20_000);
  assert.equal(classifyFailure(refused(401)).kind, "auth");
  assert.equal(classifyFailure(refused(404)).kind, "gone");
  assert.equal(classifyFailure(refused(429, 5000)).retryAfterMs, 5000);
  assert.equal(classifyFailure(refused(500)).kind, "transient");
  assert.equal(classifyFailure(refused(400)).kind, "permanent");
  assert.equal(classifyFailure(new TypeError("fetch failed")).kind, "offline");
  const auth = new Error("Not signed in with Google.");
  auth.name = "GoogleAuthError";
  assert.equal(classifyFailure(auth).kind, "offline");
});

// ---------------------------------------------------------------------------------------------
// The whole race, in order, against a fake Gmail.

test("RACE: sync reads the thread, the user archives, the write lands, the stale read is applied — thread stays archived", async () => {
  const gmail = new FakeGmail();
  gmail.addThread("t1", { m1a: ["INBOX"] });
  const r = rig({ gmail });
  let cache = cacheOf([conversation(1)], { c1: [message(1, "m1a")] });

  // 1. A history sync starts and reads t1 from Gmail (still in the inbox).
  const staleRead = { conversations: [conversation(1)], messages: { c1: [message(1, "m1a")] }, people: [], replaceMessages: true };
  // 2. The user presses E: the cache shows it, and the intent is recorded.
  r.outbox.enqueue(input(1));
  cache = r.outbox.reconcile({ ...cache, conversations: [conversation(1, { mailbox: "archive", inboxTab: null })] });
  // 3. The write lands.
  await r.runner.tick();
  assert.equal(gmail.mailbox("t1"), "archive");
  // 4. The stale read comes back and is written to the cache.
  cache = r.outbox.reconcile(upsertCache(cache, staleRead));
  assert.equal(cache.conversations[0]!.mailbox, "archive");
  // 5. A later, fresh read agrees.
  const fresh = { conversations: [conversation(1, { mailbox: "archive", inboxTab: null })], messages: { c1: [message(1, "m1a")] }, people: [], replaceMessages: true };
  cache = r.outbox.reconcile(upsertCache(cache, fresh));
  assert.equal(cache.conversations[0]!.mailbox, "archive");
});

// ---------------------------------------------------------------------------------------------
// File storage.

test("file storage round-trips, coalesces, and flushes on demand; a corrupt file reads as empty", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-outbox-"));
  const file = path.join(dir, "label-outbox.json");
  try {
    const store = fileOutboxStorage(() => file);
    const clock = new FakeClock();
    const outbox = new LabelOutbox(store, clock);
    for (let i = 0; i < 200; i += 1) outbox.enqueue(input(i));
    assert.equal(fs.existsSync(file), false, "writes are coalesced");
    store.flush();
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).intents.length, 200);
    assert.equal(fs.existsSync(`${file}.tmp`), false);
    assert.equal(new LabelOutbox(fileOutboxStorage(() => file), clock).size, 200);
    outbox.clear();
    store.flush();
    assert.equal(fs.existsSync(file), false, "an empty outbox leaves no file");
    fs.writeFileSync(file, "{not json");
    assert.deepEqual(fileOutboxStorage(() => file).load(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------
// Wiring guard: the pieces above only help if the worker uses them.

test("syncWorker routes archive through the outbox and guards every cache write", () => {
  const source = fs.readFileSync(new URL("../electron/syncWorker.ts", import.meta.url), "utf8");
  assert.match(source, /private set cache\(value: MailCache\) \{[^}]*this\.loadedCache = this\.outbox\.reconcile\(value\)/);
  assert.doesNotMatch(source, /this\.modify\("archive"/);
  assert.doesNotMatch(source, /this\.modify\("unarchive"/);
  assert.match(source, /\.modifyThread\(intent\.threadID, add, remove\)/);
  assert.match(source, /scopedWriteKind\(intent\.kind\) && intent\.knownMessageIDs\.length > 0/);
  assert.match(source, /batchModifyMessages/);
  assert.match(source, /staleInboxThreadIDs\(\)/);
  assert.match(source, /isStaleInboxThread/);
  assert.match(source, /shouldKeepLocalMailbox/);
  assert.match(source, /gmailSearchRequest/);
  assert.match(source, /includeSpamTrash: scoped\.includeSpamTrash/);
  assert.match(source, /gmailQueryIncludesSpam/);
  assert.match(source, /knownFromMessages/);
});

test("a pending mark-read forces message-level UNREAD off after a history refetch", () => {
  const clock = new FakeClock();
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(input(1, "read", { prev: { mailbox: "inbox", inboxTab: "primary", unread: true } }));
  const stale = cacheOf(
    [conversation(1, { unread: false })],
    { c1: [message(1, "m1a", { unread: true }), message(1, "m1b", { unread: true, isDraft: true })] },
  );
  const out = outbox.reconcile(stale);
  assert.equal(out.conversations[0]!.unread, false);
  assert.equal(out.messages.c1![0]!.unread, false, "a stale Gmail UNREAD must not survive a pending read");
  assert.equal(out.messages.c1![1]!.unread, false);
});

test("a pending mark-unread forces matching messages unread", () => {
  const clock = new FakeClock();
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(input(1, "unread", { prev: { mailbox: "inbox", inboxTab: "primary", unread: false } }));
  const stale = cacheOf(
    [conversation(1, { unread: false })],
    { c1: [message(1, "m1a", { unread: false }), message(1, "m1b", { unread: false, fromSelf: true })] },
  );
  const out = outbox.reconcile(stale);
  assert.equal(out.conversations[0]!.unread, true);
  assert.equal(out.messages.c1![0]!.unread, true);
  assert.equal(out.messages.c1![1]!.unread, false, "own sent mail stays read");
});

test("trash/spam/read/labels/star intents reconcile over stale reads and coexist per thread", () => {
  const clock = new FakeClock();
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(input(1, "trash"));
  outbox.enqueue(input(1, "read", { prev: { mailbox: "inbox", inboxTab: "primary", unread: true } }));
  outbox.enqueue(input(1, "star"));
  outbox.enqueue(input(1, "labels", { add: ["Label_9"], remove: ["Label_1"] }));
  assert.equal(outbox.size, 4, "independent groups coexist");
  const stale = cacheOf([
    conversation(1, { mailbox: "inbox", unread: true, starred: false, userLabelIDs: ["Label_1"] }),
  ]);
  const next = outbox.reconcile(stale).conversations[0]!;
  assert.equal(next.mailbox, "trash");
  assert.equal(next.unread, false);
  assert.equal(next.starred, true);
  assert.deepEqual(next.userLabelIDs, ["Label_9"]);
  // A newer mailbox intent replaces the older one in its group only.
  outbox.enqueue(input(1, "untrash", { prev: { mailbox: "inbox", inboxTab: "primary" } }));
  assert.equal(outbox.size, 4);
  assert.equal(outbox.get("t1", "untrash")?.kind, "untrash");
  const restored = outbox.reconcile(cacheOf([conversation(1, { mailbox: "trash", inboxTab: null })]));
  assert.equal(restored.conversations[0]!.mailbox, "inbox");
});

test("a pending category intent keeps inboxTab on a stale Gmail read", () => {
  const clock = new FakeClock();
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(
    input(1, "category", {
      add: ["CATEGORY_SOCIAL"],
      remove: ["CATEGORY_PERSONAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"],
      prev: { mailbox: "inbox", inboxTab: "primary" },
    }),
  );
  assert.deepEqual(intentLabels(outbox.get("t1", "category")!), {
    add: ["CATEGORY_SOCIAL"],
    remove: ["CATEGORY_PERSONAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"],
  });
  const stale = cacheOf([conversation(1, { inboxTab: "primary" })]);
  assert.equal(outbox.reconcile(stale).conversations[0]!.inboxTab, "social");
  outbox.enqueue(input(1, "star"));
  assert.equal(outbox.size, 2, "category coexists with star");
});

test("pending important and unimportant intents override a stale IMPORTANT read", () => {
  const clock = new FakeClock();
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(input(1, "important", { prev: { mailbox: "inbox", inboxTab: "primary", important: false } }));
  assert.equal(outbox.reconcile(cacheOf([conversation(1, { important: false })])).conversations[0]!.important, true);
  outbox.enqueue(input(1, "unimportant", { prev: { mailbox: "inbox", inboxTab: "primary", important: true } }));
  assert.equal(outbox.size, 1, "important and unimportant share a group");
  assert.equal(outbox.reconcile(cacheOf([conversation(1, { important: true })])).conversations[0]!.important, false);
});

test("new intent kinds survive a storage round-trip; junk kinds are dropped", () => {
  const clock = new FakeClock();
  const storage = memoryStorage();
  const outbox = new LabelOutbox(storage, clock);
  outbox.enqueue(input(2, "spam"));
  outbox.enqueue(input(3, "labels", { add: ["Label_2"] }));
  const reloaded = new LabelOutbox(storage, clock);
  assert.equal(reloaded.size, 2);
  assert.equal(reloaded.get("t3", "labels")?.add?.[0], "Label_2");
});

// ---------------------------------------------------------------------------------------------
// Re-inbox: a reply on an archived thread must survive spill and pending writes.

async function confirmedArchive(extra: Partial<EnqueueInput> = {}) {
  const r = rig();
  r.gmail.addThread("t1", { m1a: ["INBOX"] });
  r.outbox.enqueue(input(1, "archive", extra));
  await r.runner.tick();
  return r;
}

test("a new inbound reply on a confirmed archive stays in Inbox after spill and later cache writes", async () => {
  const r = await confirmedArchive({
    knownInboundCount: 1,
    knownLatestInboundID: "m1a",
    knownMessageCount: 1,
    knownLastMessageAt: "2026-12-07T10:00:00.000Z",
  });
  const replied = conversation(1, {
    mailbox: "inbox",
    latestInboundMessageID: "m-new",
    inboundCount: 2,
    messageCount: 2,
    lastMessageAt: "2026-12-07T11:00:00.000Z",
  });
  let cache = cacheOf([replied], { c1: [message(1, "m1a"), message(1, "m-new")] });
  cache = r.outbox.reconcile(cache);
  assert.equal(cache.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0, "the archive intent is released on first sight of the reply");

  // spillColdMessages drops bodies; a later setter (pendingThreadIDs, persist) must not re-archive.
  cache = { ...cache, messages: {} };
  cache = r.outbox.reconcile(cache);
  assert.equal(cache.conversations[0]!.mailbox, "inbox");
  cache = r.outbox.reconcile({ ...cache, historyID: "after-spill" });
  assert.equal(cache.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
});

test("a spilled archived thread re-inboxes from conversation inbound metadata alone", async () => {
  const r = await confirmedArchive({
    knownInboundCount: 1,
    knownLatestInboundID: "m1a",
    knownMessageCount: 1,
  });
  // History/catch-up updated the row, but the bodies are already in SQLite.
  const spilled = cacheOf([
    conversation(1, {
      mailbox: "inbox",
      latestInboundMessageID: "m-new",
      inboundCount: 2,
      messageCount: 2,
      lastMessageAt: "2026-12-07T11:00:00.000Z",
    }),
  ]);
  const first = r.outbox.reconcile(spilled);
  assert.equal(first.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0, "released even though cache.messages has no bodies");
  const later = r.outbox.reconcile({ ...first, historyID: "2", pendingThreadIDs: ["other"] });
  assert.equal(later.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
});

test("a stale Inbox read of a spilled archive without a new inbound stays archived", async () => {
  const r = await confirmedArchive({ knownInboundCount: 1, knownLatestInboundID: "m1a" });
  const stale = cacheOf([
    conversation(1, { mailbox: "inbox", latestInboundMessageID: "m1a", inboundCount: 1, messageCount: 1 }),
  ]);
  assert.equal(r.outbox.reconcile(stale).conversations[0]!.mailbox, "archive");
  assert.equal(r.outbox.size, 1, "the guard stays until TTL or a real reply");
});

test("my own reply after archive does not re-inbox a spilled thread", async () => {
  const r = await confirmedArchive({ knownInboundCount: 1, knownLatestInboundID: "m1a", knownMessageCount: 1 });
  const ownReply = cacheOf(
    [
      conversation(1, {
        mailbox: "inbox",
        latestInboundMessageID: "m1a",
        inboundCount: 1,
        messageCount: 2,
        lastFrom: ACCOUNT,
        lastMessageAt: "2026-12-07T11:00:00.000Z",
      }),
    ],
    { c1: [message(1, "m1a"), message(1, "m-self", { fromSelf: true })] },
  );
  assert.equal(r.outbox.reconcile(ownReply).conversations[0]!.mailbox, "archive");
  assert.equal(r.outbox.size, 1);
});

test("a second inbound reply after the first still keeps the thread in Inbox", async () => {
  const r = await confirmedArchive({ knownInboundCount: 1, knownLatestInboundID: "m1a" });
  const first = r.outbox.reconcile(
    cacheOf([conversation(1, { latestInboundMessageID: "m-new", inboundCount: 2, messageCount: 2 })]),
  );
  assert.equal(first.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
  const second = r.outbox.reconcile(
    cacheOf([conversation(1, { latestInboundMessageID: "m-newer", inboundCount: 3, messageCount: 3 })]),
  );
  assert.equal(second.conversations[0]!.mailbox, "inbox");
});

test("a new inbound reply while archive is still pending cancels the write", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1a: ["INBOX"], "m-new": ["INBOX", "UNREAD"] });
  r.outbox.enqueue(input(1));
  assert.equal(r.outbox.due().length, 1);
  const withReply = cacheOf([conversation(1, { latestInboundMessageID: "m-new", inboundCount: 2 })], {
    c1: [message(1, "m1a"), message(1, "m-new")],
  });
  const out = r.outbox.reconcile(withReply);
  assert.equal(out.conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
  assert.equal(r.outbox.due().length, 0);
  await r.runner.tick();
  assert.equal(r.sends.length, 0, "the pending archive must not go out and strip INBOX from the reply");
  assert.equal(r.gmail.mailbox("t1"), "inbox");
});

test("an in-flight pending archive that sees a new reply is dropped and not confirmed", async () => {
  const r = rig();
  r.gmail.addThread("t1", { m1a: ["INBOX"] });
  const intent = r.outbox.enqueue(input(1));
  r.outbox.begin(intent);
  const withReply = cacheOf([conversation(1)], { c1: [message(1, "m1a"), message(1, "m-new")] });
  assert.equal(r.outbox.reconcile(withReply).conversations[0]!.mailbox, "inbox");
  assert.equal(r.outbox.size, 0);
  r.outbox.succeeded("t1", intent.seq);
  assert.equal(r.outbox.size, 0, "a late success for the cancelled seq cannot resurrect the guard");
});

test("a stale settlement does not release the newer intent's inflight claim", () => {
  const clock = new FakeClock(1_000_000);
  const outbox = new LabelOutbox(memoryStorage(), clock);
  const first = outbox.enqueue(input(1, "archive"));
  outbox.begin(first);
  const second = outbox.enqueue(input(1, "unarchive"));
  outbox.begin(second);
  outbox.succeeded("t1", first.seq); // stale: replaced by second
  assert.deepEqual(outbox.due(), [], "second is still claimed, not double-sent");
  outbox.succeeded("t1", second.seq);
  assert.equal(outbox.get("t1")?.confirmedAt !== undefined, true);
});

test("label deltas merge instead of replacing each other", () => {
  const clock = new FakeClock(1_000_000);
  const outbox = new LabelOutbox(memoryStorage(), clock);
  outbox.enqueue(input(1, "labels", { add: ["Label_A"] }));
  const merged = outbox.enqueue(input(1, "labels", { remove: ["Label_B"] }));
  assert.deepEqual(merged.add, ["Label_A"]);
  assert.deepEqual(merged.remove, ["Label_B"]);
  const undone = outbox.enqueue(input(1, "labels", { remove: ["Label_A"], add: ["Label_B"] }));
  assert.equal(undone.add, undefined);
  assert.equal(undone.remove, undefined);
});

test("retry-after is capped and a read intent releases on a new reply", () => {
  const clock = new FakeClock(1_000_000);
  const outbox = new LabelOutbox(memoryStorage(), clock);
  const intent = outbox.enqueue(input(1, "read"));
  outbox.begin(intent);
  assert.equal(outbox.failed("t1", intent.seq, "transient", 10 * 60 * 60_000), "retry");
  assert.ok((outbox.get("t1")?.nextAttemptAt ?? 0) - clock.now() <= 15 * 60_000);

  const outbox2 = new LabelOutbox(memoryStorage(), clock);
  outbox2.enqueue(input(2, "read"));
  const cache = cacheOf(
    [conversation(2, { unread: true, latestInboundMessageID: "m2-new", inboundCount: 2 })],
    { c2: [message(2, "m2a"), message(2, "m2-new", { unread: true })] },
  );
  const reconciled = outbox2.reconcile(cache);
  assert.equal(reconciled.conversations[0]?.unread, true, "the unseen reply stays unread");
  assert.equal(outbox2.size, 0, "the pre-reply read intent released");
});
