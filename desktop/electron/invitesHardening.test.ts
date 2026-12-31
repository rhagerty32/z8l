/**
 * Calendar invites: races, edge cases and the activation backfill (Dec 10, 2026 hardening pass).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { CALENDAR_EVENTS_SCOPE, CALENDAR_READ_SCOPE } from "./calendarApi.js";
import { withMessageFace } from "./conversationFace.js";
import { inviteFaceOf, resolveInviteFace } from "./inviteFace.js";
import { GOOGLE_MEET_ICS } from "./inviteFixtures.js";
import { parseIcs } from "./inviteParse.js";
import { INVITE_BACKFILL_VERSION, INVITE_SCAN_VERSION, InviteScanner, type InviteCandidate } from "./inviteScan.js";
import { INVITE_SCHEMA, InviteStore } from "./inviteStore.js";
import { wallTimeToUtc } from "./inviteTimezones.js";
import { BACKFILL_RETRY_MS, InviteSync, type InviteHost, type InviteProgress } from "./inviteSync.js";
import { MailMirror } from "./snapshotDiff.js";
import { BackgroundSyncs, combineSyncIndicator } from "./syncActivity.js";
import type { GmailMessage } from "./gmailApi.js";
import type { Conversation, MailCache, Message, MessageInvite } from "./types.js";

const ME = "ryan@spotparking.com";
const NOW = Date.parse("2026-12-10T15:00:00Z");
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const ICS_FILE = { id: "f", filename: "invite.ics", mimeType: "text/calendar", byteCount: 1, kind: "other" } as unknown as Message["attachments"][number];

function invite(patch: Partial<MessageInvite> = {}): MessageInvite {
  return { uid: "uid-1", sequence: 0, method: "request", title: "Sync", startMs: NOW + 3_600_000, endMs: NOW + 5_400_000, provider: "meet", ...patch };
}

function message(id: string, patch: Partial<Message> = {}): Message {
  return {
    id,
    conversationID: "c1",
    from: "carly@evolutionpgs.com",
    sentAt: new Date(NOW - 3_600_000).toISOString(),
    body: "hello",
    recipientEmails: [ME],
    attachments: [],
    gmailMessageID: `g-${id}`,
    ...patch,
  };
}

function conversation(id: string, patch: Partial<Conversation> = {}): Conversation {
  return {
    id,
    accountID: ME,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Invitation: Sync",
    participantEmails: [ME],
    lastMessageAt: new Date(NOW - 3_600_000).toISOString(),
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: `t-${id}`,
    ...patch,
  };
}

function memoryStore(): InviteStore {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
  db.exec(INVITE_SCHEMA);
  return new InviteStore(db);
}

const gm = (id: string, ics?: string, threadId = `t-${id}`): GmailMessage =>
  ({
    id,
    threadId,
    payload: {
      mimeType: "multipart/mixed",
      parts: ics
        ? [{ partId: "1", mimeType: "text/calendar", filename: "", body: { size: 1, data: b64(ics) } }]
        : [{ partId: "1", mimeType: "text/plain", body: { size: 1, data: b64("hi") } }],
    },
  }) as GmailMessage;

type HostOpts = {
  scopes?: string[];
  messages?: Record<string, GmailMessage>;
  sweepIds?: { id: string; threadId: string }[];
  quota?: () => boolean;
  live?: () => boolean;
};

function fakeHost(opts: HostOpts = {}) {
  const store = memoryStore();
  const convs: Conversation[] = [conversation("c1")];
  const msgs: Record<string, Message[]> = { c1: [message("a")] };
  let commits = 0;
  const progress: (InviteProgress | null)[] = [];
  const fetched: string[] = [];
  const logs: string[] = [];
  const host: InviteHost = {
    live: opts.live ?? (() => true),
    blocked: () => false,
    conversations: () => convs,
    messagesOf: (id) => msgs[id] ?? [],
    replaceMessages: (id, list) => {
      msgs[id] = list;
      const i = convs.findIndex((c) => c.id === id);
      if (i >= 0) convs[i] = withMessageFace(convs[i], list);
    },
    patchInvite: (id, face) => {
      const i = convs.findIndex((c) => c.id === id);
      convs[i] = { ...convs[i], invite: face };
    },
    commit: () => {
      commits += 1;
    },
    selfEmails: () => [ME],
    scopes: () => opts.scopes ?? [],
    token: async () => "tok",
    store: () => store,
    gmail: {
      messageParts: async (id) => {
        fetched.push(id);
        if (opts.quota?.()) throw new Error("quota exceeded");
        const m = opts.messages?.[id];
        if (!m) throw new Error("404 not found");
        return m;
      },
      attachment: async () => ({}),
      messageIdPage: async () => {
        if (opts.quota?.()) throw new Error("quota exceeded");
        return { messages: opts.sweepIds ?? [] };
      },
    },
    log: (message) => logs.push(message),
    isRetryable: (error) => error instanceof Error && /quota/.test(error.message),
    noteError: () => {},
    fetchImpl: (async () => new Response(JSON.stringify({ items: [] }), { status: 200 })) as unknown as typeof fetch,
    now: () => NOW,
    peekMessages: (id) => msgs[id] ?? [],
    residentMessages: (id) => msgs[id],
    progress: (p) => progress.push(p),
    yieldNow: async () => {},
  };
  return { host, store, convs, msgs, commits: () => commits, progress, fetched, logs };
}

// ---------- hydrate: synchronous fold-in before any push ----------

test("hydrate: a stored invite goes back on its message, synchronously, and same array when nothing changes", () => {
  const { host, store } = fakeHost();
  const sync = new InviteSync(host);
  const list = [message("a"), message("b")];
  assert.equal(sync.hydrate("c1", list), list, "nothing stored: same array");
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  const next = sync.hydrate("c1", list);
  assert.notEqual(next, list);
  assert.equal(next[0].invite?.uid, "uid-1");
  assert.equal(next[1], list[1], "untouched messages keep their identity (no needless re-render)");
});

test("hydrate: hints the scan ruled out (none or error) are dropped; unscanned and invite-bearing ones are handled", () => {
  const { host, store } = fakeHost();
  const sync = new InviteSync(host);
  store.markScanned([{ gmailMessageID: "g-none" }], "none", NOW);
  store.markScanned([{ gmailMessageID: "g-err" }], "error", NOW);
  const list = [
    message("none", { inviteHint: { via: "headers" } }),
    message("err", { inviteHint: { via: "part" } }),
    message("fresh", { inviteHint: { via: "part" } }),
    message("both", { invite: invite(), inviteHint: { via: "part" } }),
  ];
  const next = sync.hydrate("c1", list);
  assert.equal(next[0].inviteHint, undefined);
  assert.equal(next[1].inviteHint, undefined);
  assert.deepEqual(next[2].inviteHint, { via: "part" }, "still pending: the reader keeps holding it");
  assert.equal(next[3].inviteHint, undefined, "an invite never travels with a stale hint");
  assert.ok(next[3].invite);
});

test("hydrate: a sweep hit parsed before its thread was cached is claimed by the thread", () => {
  const { host, store } = fakeHost();
  store.put({ gmailMessageID: "g-a", conversationID: "", gmailThreadID: "t-c1", invite: invite() }, NOW);
  assert.deepEqual(store.conversationsFor("uid-1"), []);
  new InviteSync(host).hydrate("c1", [message("a")], "t-c1");
  assert.deepEqual(store.conversationsFor("uid-1"), ["c1"], "restamps by UID and dropConversation now find it");
});

test("sync: a thread that lands after its sweep hit was stored gets the invite on ingest", () => {
  const { host, store, convs, msgs } = fakeHost();
  store.put({ gmailMessageID: "g-a", conversationID: "", gmailThreadID: "t-c1", invite: invite() }, NOW);
  msgs.c1 = [message("a", { inviteHint: { via: "headers" } })];
  new InviteSync(host).noteIngest(["c1"]);
  assert.equal(msgs.c1[0].invite?.uid, "uid-1");
  assert.equal(msgs.c1[0].inviteHint, undefined);
  assert.equal(convs[0].invite?.uid, "uid-1");
});

test("sync: a metadata re-sync that brings the hint back on a ruled-out message does not re-hold the reader", () => {
  const { host, store, msgs, commits } = fakeHost();
  store.markScanned([{ gmailMessageID: "g-a", conversationID: "c1" }], "none", NOW);
  msgs.c1 = [message("a", { inviteHint: { via: "headers" } })];
  const sync = new InviteSync(host);
  sync.noteIngest(["c1"]);
  assert.equal(msgs.c1[0].inviteHint, undefined);
  assert.equal(sync.scanner.pending, 0, "and it is not fetched again");
  assert.equal(commits(), 1);
});

// ---------- open: no raw-email flash ----------

test("open: a calendar file without a hint gets one (reader holds the template) and is scanned eagerly", async () => {
  const { host, msgs, convs, commits } = fakeHost({ messages: { "g-a": gm("g-a", GOOGLE_MEET_ICS, "t-c1") } });
  msgs.c1 = [message("a", { attachments: [ICS_FILE] })];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  assert.deepEqual(msgs.c1[0].inviteHint, { via: "part" }, "first frame already knows an invite is coming");
  assert.equal(commits(), 1, "committed before the caller pushes the open");
  assert.equal(sync.scanner.pending, 1);
  await sync.scanner.run();
  assert.equal(msgs.c1[0].invite?.provider, "meet");
  assert.equal(msgs.c1[0].inviteHint, undefined);
  assert.equal(convs[0].invite?.provider, "meet");
});

test("open: when the scan finds no invite, the hint is cleared so the reader shows the email at once", async () => {
  const { host, msgs, store } = fakeHost({ messages: { "g-a": gm("g-a", undefined, "t-c1") } });
  msgs.c1 = [message("a", { attachments: [ICS_FILE] })];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  await sync.scanner.run();
  assert.equal(msgs.c1[0].inviteHint, undefined);
  assert.equal(msgs.c1[0].invite, undefined);
  assert.equal(store.scanResults(["g-a"]).get("g-a"), "none");
});

test("open: an unreadable message is recorded as error (not none) and its hint cleared", async () => {
  const { host, msgs, store } = fakeHost({ messages: {} });
  msgs.c1 = [message("a", { attachments: [ICS_FILE] })];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  await sync.scanner.run();
  assert.equal(store.scanResults(["g-a"]).get("g-a"), "error");
  assert.equal(msgs.c1[0].inviteHint, undefined);
});

test("open: a thread that does not read like an invite is not touched (no commit, no scan)", () => {
  const { host, convs, msgs, commits } = fakeHost();
  convs[0] = conversation("c1", { subject: "Lunch?" });
  msgs.c1 = [message("a")];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  assert.equal(commits(), 0);
  assert.equal(sync.scanner.pending, 0);
});

// ---------- scanner races ----------

function scanner(store: InviteStore, fetchMessage: (id: string) => Promise<GmailMessage>, extra: Partial<ConstructorParameters<typeof InviteScanner>[0]> = {}) {
  const parsed: string[] = [];
  const ruled: string[] = [];
  const s = new InviteScanner({
    store,
    fetchMessage,
    fetchAttachment: async () => ({}),
    selfEmails: () => [ME],
    now: () => NOW,
    blocked: () => false,
    onParsed: (rows) => parsed.push(...rows.map((r) => r.gmailMessageID)),
    onRuledOut: (rows) => ruled.push(...rows.map((r) => r.gmailMessageID)),
    isRetryable: (e) => e instanceof Error && /quota/.test(e.message),
    ...extra,
  });
  return { s, parsed, ruled };
}

const cand = (id: string, conversationID = `c-${id}`, priority: InviteCandidate["priority"] = "eager"): InviteCandidate => ({ gmailMessageID: id, gmailThreadID: `t-${id}`, conversationID, priority });

test("scanner: a thread removed while its message is in flight stores and reports nothing", async () => {
  const store = memoryStore();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { s, parsed } = scanner(store, async (id) => {
    await gate;
    return gm(id, GOOGLE_MEET_ICS);
  });
  s.enqueue([cand("a", "c-gone")]);
  const run = s.run();
  s.forget(["c-gone"]);
  release();
  await run;
  assert.deepEqual(parsed, []);
  assert.equal(store.forMessages(["a"]).size, 0, "no orphan invite row for a thread that left");
});

test("scanner: a message in flight is not queued twice; a duplicate enqueue upgrades priority and fills ids", async () => {
  const store = memoryStore();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const seen: string[] = [];
  const { s } = scanner(store, async (id) => {
    seen.push(id);
    await gate;
    return gm(id, GOOGLE_MEET_ICS);
  });
  s.enqueue([cand("a"), { ...cand("b", ""), priority: "lazy" }]);
  const run = s.run();
  await Promise.resolve();
  assert.equal(s.enqueue([cand("a")], { force: true }), 0, "in flight");
  assert.equal(s.enqueue([{ ...cand("b"), attachmentId: "att" }]), 0, "already queued");
  release();
  await run;
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(store.forMessages(["b"]).get("b")?.conversationID, "c-b", "conversation id filled by the later enqueue");
});

test("scanner: a broken first inline calendar part does not hide a good second one", async () => {
  const store = memoryStore();
  const twoParts = {
    id: "a",
    threadId: "t-a",
    payload: {
      mimeType: "multipart/mixed",
      parts: [
        { partId: "1", mimeType: "text/calendar", filename: "", body: { size: 1, data: b64("BEGIN:VCALENDAR\r\nEND:VCALENDAR") } },
        { partId: "2", mimeType: "application/ics", filename: "invite.ics", body: { size: 1, data: b64(GOOGLE_MEET_ICS) } },
      ],
    },
  } as GmailMessage;
  const { s, parsed } = scanner(store, async () => twoParts);
  s.enqueue([cand("a")]);
  await s.run();
  assert.deepEqual(parsed, ["a"]);
});

test("store: a late none/error never downgrades an invite in the ledger", () => {
  const store = memoryStore();
  store.put({ gmailMessageID: "a", conversationID: "c", gmailThreadID: "t", invite: invite() }, NOW);
  store.markScanned([{ gmailMessageID: "a" }], "error", NOW + 1);
  store.markScanned([{ gmailMessageID: "a" }], "none", NOW + 2);
  assert.equal(store.scanResults(["a"]).get("a"), "invite");
  assert.equal(store.errored(10).length, 0);
});

test("sync: a late duplicate scan result for the same message does not churn the open thread", () => {
  const { host, msgs, commits } = fakeHost();
  const parsed = invite();
  msgs.c1 = [message("a", { invite: parsed })];
  const sync = new InviteSync(host);
  sync.applyParsed([{ gmailMessageID: "g-a", gmailThreadID: "t-c1", conversationID: "c1", invite: { ...parsed } }]);
  const first = msgs.c1;
  sync.applyParsed([{ gmailMessageID: "g-a", gmailThreadID: "t-c1", conversationID: "c1", invite: { ...parsed } }]);
  assert.equal(msgs.c1, first);
  assert.ok(commits() <= 1);
});

// ---------- sweep: resume after interruption ----------

test("sweep: the scan version is stamped only after its queue drains, so a quota pause re-runs the eager window", async () => {
  let quota = false;
  let pauseScans = true;
  const { host, store, convs } = fakeHost({
    messages: { m1: gm("m1", GOOGLE_MEET_ICS) },
    sweepIds: [{ id: "m1", threadId: "t-x" }],
    quota: () => quota,
  });
  convs[0] = conversation("c1", { subject: "Lunch?" });
  const realParts = host.gmail.messageParts;
  host.gmail.messageParts = async (id) => {
    if (pauseScans) throw new Error("quota exceeded");
    return realParts(id);
  };
  const sync = new InviteSync(host);
  await sync.sweep(true);
  assert.equal(store.meta("inviteScanVersion"), null, "paused mid-drain: not stamped");
  assert.equal(sync.scanner.pending, 1);
  pauseScans = false;
  await sync.sweep(true);
  assert.equal(store.meta("inviteScanVersion"), INVITE_SCAN_VERSION);
  assert.equal(store.forMessages(["m1"]).size, 1);
  void quota;
});

// ---------- activation backfill ----------

test("backfill: only with Calendar connected, once per version, with progress on the shared indicator", async () => {
  const { host, store, convs, msgs, progress } = fakeHost({
    scopes: [CALENDAR_EVENTS_SCOPE],
    messages: { "g-b": gm("g-b", GOOGLE_MEET_ICS, "t-c2"), "g-s": gm("g-s", GOOGLE_MEET_ICS, "t-c3") },
    sweepIds: [{ id: "g-s", threadId: "t-c3" }],
  });
  // c1: a stored invite its cached message lost. c2: a calendar file never scanned. c3: a sweep-only hit.
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  convs.push(conversation("c2", { subject: "Planning" }), conversation("c3", { subject: "Fwd: notes" }));
  msgs.c2 = [message("b", { conversationID: "c2", attachments: [ICS_FILE] })];
  msgs.c3 = [message("s", { conversationID: "c3" })];
  const sync = new InviteSync(host);
  assert.equal(sync.needsBackfill(), true, "existing user upgrading with Calendar connected");
  const result = await sync.ensureBackfill();
  assert.equal(result.status, "done");
  assert.equal(msgs.c1[0].invite?.uid, "uid-1", "stored invite re-attached");
  assert.equal(msgs.c2[0].invite?.provider, "meet", "cached calendar file parsed");
  assert.equal(msgs.c3[0].invite?.provider, "meet", "sweep hit attached to its cached thread");
  assert.ok(convs.every((c) => c.invite), "every row restamped");
  assert.equal(sync.backfillState()?.status, "done");
  assert.equal(sync.backfillState()?.version, INVITE_BACKFILL_VERSION);
  assert.equal(store.meta("inviteScanVersion"), INVITE_SCAN_VERSION, "regular sweep need not repeat the eager window");
  const shown = progress.filter((p): p is InviteProgress => Boolean(p));
  assert.ok(shown.length >= 2 && shown.every((p) => p.label === "Finding calendar invites…" && p.done <= p.total));
  assert.equal(progress.at(-1), null, "indicator released at the end");
  assert.equal(sync.needsBackfill(), false);
  assert.deepEqual(await sync.ensureBackfill(), { status: "skipped", why: "complete" }, "not re-run on every restart");
});

test("backfill: without Calendar it is not needed; connecting Calendar runs it again from the top", async () => {
  const scopes: string[] = [];
  const { host } = fakeHost({ messages: {} });
  host.scopes = () => scopes;
  const sync = new InviteSync(host);
  assert.equal(sync.needsBackfill(), false);
  assert.deepEqual(await sync.ensureBackfill(), { status: "skipped", why: "no-calendar" });
  scopes.push(CALENDAR_READ_SCOPE);
  assert.equal((await sync.requestBackfill("calendar-connected")).status, "done");
  assert.equal(sync.backfillState()?.reason, "calendar-connected");
  scopes.push(CALENDAR_EVENTS_SCOPE);
  assert.equal(sync.needsBackfill(), false);
  assert.equal((await sync.requestBackfill("calendar-upgraded")).status, "done", "a scope upgrade runs it again");
});

test("backfill: interrupted by quota it stays pending and resumes cleanly; the ledger skips what is done", async () => {
  let quota = true;
  const { host, store, msgs, fetched } = fakeHost({
    scopes: [CALENDAR_EVENTS_SCOPE],
    messages: { "g-a": gm("g-a", GOOGLE_MEET_ICS, "t-c1") },
    quota: () => quota,
  });
  msgs.c1 = [message("a", { attachments: [ICS_FILE] })];
  const sync = new InviteSync(host);
  const first = await sync.ensureBackfill();
  assert.equal(first.status, "paused");
  assert.equal(sync.backfillState()?.status, "pending", "a quit now resumes on the next launch");
  assert.equal(store.scanned(["g-a"]).size, 0);
  quota = false;
  assert.deepEqual(await sync.ensureBackfill(), { status: "paused", queued: 0, found: 0 }, "regular syncs wait before walking the mailbox again");
  let clock = NOW;
  host.now = () => clock;
  clock = NOW + BACKFILL_RETRY_MS + 1;
  const second = await sync.ensureBackfill();
  assert.equal(second.status, "done");
  assert.equal(msgs.c1[0].invite?.provider, "meet");
  const before = fetched.length;
  await sync.requestBackfill("again");
  assert.equal(fetched.length, before, "parsed messages are never fetched again");
});

test("backfill: earlier errors and unreadable calendar files get exactly one more look", async () => {
  const { host, store, msgs, fetched } = fakeHost({
    scopes: [CALENDAR_EVENTS_SCOPE],
    messages: { "g-a": gm("g-a", GOOGLE_MEET_ICS, "t-c1"), "g-x": gm("g-x", GOOGLE_MEET_ICS, "t-zz") },
  });
  msgs.c1 = [message("a", { attachments: [ICS_FILE] })];
  store.markScanned([{ gmailMessageID: "g-a", conversationID: "c1" }], "none", NOW - 1000);
  store.markScanned([{ gmailMessageID: "g-x", conversationID: "" }], "error", NOW - 1000);
  const sync = new InviteSync(host);
  await sync.ensureBackfill();
  assert.deepEqual(fetched.sort(), ["g-a", "g-x"]);
  assert.equal(msgs.c1[0].invite?.provider, "meet");
  assert.equal(store.scanResults(["g-x"]).get("g-x"), "invite");
});

test("backfill: concurrent callers share one run", async () => {
  const { host } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE], messages: {} });
  const sync = new InviteSync(host);
  const a = sync.ensureBackfill();
  const b = sync.ensureBackfill();
  const c = sync.backfill();
  assert.equal(a, b);
  assert.equal(b, c);
  await a;
  assert.equal(sync.backfilling, null);
});

// ---------- faces ----------

test("face: an occurrence row is restamped from its own occurrence, not the series", () => {
  const { host, store, convs, msgs } = fakeHost();
  const occurrence = invite({ recurrenceId: "20261217T210000Z", startMs: NOW + 7 * 86_400_000 });
  msgs.c1 = [message("a", { invite: occurrence })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: occurrence }, NOW);
  // A cancel of the whole series lands in another thread, and a move of just this occurrence.
  store.put({ gmailMessageID: "g-s", conversationID: "c9", gmailThreadID: "t-c9", invite: invite({ sequence: 2, startMs: NOW + 99 }) }, NOW);
  new InviteSync(host).restamp(["c1"]);
  assert.equal(convs[0].invite?.startMs, occurrence.startMs, "the series' time does not overwrite this occurrence");
  assert.equal(convs[0].invite?.recurrenceId, "20261217T210000Z");
});

test("face: a cancel followed by a re-invite with a higher SEQUENCE is live again", () => {
  const canceled = { ...inviteFaceOf(invite({ method: "cancel", sequence: 1 })) };
  assert.equal(canceled.state, "canceled");
  const back = resolveInviteFace(canceled, invite({ sequence: 2 }), undefined);
  assert.equal(back.state, "updated");
  const still = resolveInviteFace(canceled, invite({ method: "cancel", sequence: 1 }), undefined);
  assert.equal(still.state, "canceled");
});

// ---------- parse edge cases ----------

const wrap = (lines: string[]) => ["BEGIN:VCALENDAR", "METHOD:REQUEST", ...lines, "END:VCALENDAR"].join("\r\n");

test("parse: a UTF-8 BOM in front of BEGIN:VCALENDAR still parses", () => {
  const ics = "\uFEFF" + wrap(["BEGIN:VEVENT", "UID:bom", "DTSTART:20261211T170000Z", "SUMMARY:BOM", "END:VEVENT"]);
  assert.equal(parseIcs(ics)?.uid, "bom");
});

test("parse: RECURRENCE-ID is one key whether written with TZID (Google) or in UTC (Outlook)", () => {
  const google = parseIcs(wrap(["BEGIN:VEVENT", "UID:r", "RECURRENCE-ID;TZID=America/Denver:20261217T140000", "DTSTART;TZID=America/Denver:20261217T150000", "END:VEVENT"]));
  const outlook = parseIcs(wrap(["BEGIN:VEVENT", "UID:r", "RECURRENCE-ID:20261217T210000Z", "DTSTART:20261217T220000Z", "END:VEVENT"]));
  const allDay = parseIcs(wrap(["BEGIN:VEVENT", "UID:r", "RECURRENCE-ID;VALUE=DATE:20261217", "DTSTART;VALUE=DATE:20261218", "END:VEVENT"]));
  assert.equal(google?.recurrenceId, "20261217T210000Z");
  assert.equal(outlook?.recurrenceId, "20261217T210000Z");
  assert.equal(allDay?.recurrenceId, "20261217");
});

test("parse: an unknown TZID uses the file's VTIMEZONE rules, DAYLIGHT in summer and STANDARD in winter", () => {
  const tz = [
    "BEGIN:VTIMEZONE",
    "TZID:Custom Mountain",
    "BEGIN:STANDARD",
    "DTSTART:16011104T020000",
    "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11",
    "TZOFFSETFROM:-0600",
    "TZOFFSETTO:-0700",
    "END:STANDARD",
    "BEGIN:DAYLIGHT",
    "DTSTART:16010311T020000",
    "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3",
    "TZOFFSETFROM:-0700",
    "TZOFFSETTO:-0600",
    "END:DAYLIGHT",
    "END:VTIMEZONE",
  ];
  const july = parseIcs(wrap([...tz, "BEGIN:VEVENT", "UID:j", 'DTSTART;TZID="Custom Mountain":20260715T090000', "END:VEVENT"]));
  const january = parseIcs(wrap([...tz, "BEGIN:VEVENT", "UID:w", 'DTSTART;TZID="Custom Mountain":20260115T090000', "END:VEVENT"]));
  assert.equal(new Date(july!.startMs).toISOString(), "2026-07-15T15:00:00.000Z");
  assert.equal(new Date(january!.startMs).toISOString(), "2026-01-15T16:00:00.000Z");
});

test("timezones: a wall time in the spring-forward gap lands just after the jump; fall-back picks the first", () => {
  // 2:30 AM on Mar 8, 2026 never happened in Denver; it reads as 3:30 AM MDT.
  assert.equal(new Date(wallTimeToUtc({ year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 }, "America/Denver")).toISOString(), "2026-03-08T09:30:00.000Z");
  // 3:30 AM MDT that day is a real time.
  assert.equal(new Date(wallTimeToUtc({ year: 2026, month: 3, day: 8, hour: 3, minute: 30, second: 0 }, "America/Denver")).toISOString(), "2026-03-08T09:30:00.000Z");
  // 1:30 AM on Nov 1, 2026 happens twice: the first (MDT) one.
  assert.equal(new Date(wallTimeToUtc({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0 }, "America/Denver")).toISOString(), "2026-11-01T07:30:00.000Z");
  assert.equal(new Date(wallTimeToUtc({ year: 2026, month: 7, day: 1, hour: 9, minute: 0, second: 0 }, "America/Denver")).toISOString(), "2026-07-01T15:00:00.000Z");
});

test("parse: malformed files are rejected, not thrown", () => {
  assert.equal(parseIcs(wrap(["BEGIN:VEVENT", "DTSTART:20261211T170000Z", "END:VEVENT"])), null, "no UID");
  assert.equal(parseIcs(wrap(["BEGIN:VEVENT", "UID:x", "DTSTART:garbage", "END:VEVENT"])), null, "bad start");
  assert.ok(parseIcs("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20261211T170000Z")?.uid === "x", "truncated but usable");
  const parsed = parseIcs(GOOGLE_MEET_ICS, { selfEmails: [ME] });
  assert.ok(parsed && parsed.endMs >= parsed.startMs);
});

// ---------- one syncing indicator ----------

test("indicator: Gmail's pull owns the label; background syncs show under it once Gmail is done", () => {
  const tasks = new BackgroundSyncs();
  assert.equal(tasks.set("invites", { label: "Finding calendar invites…", done: 3, total: 10 }), true, "start is an edge");
  assert.equal(tasks.set("invites", { label: "Finding calendar invites…", done: 5, total: 10 }), false, "update is not");
  tasks.set("calendar", { label: "Syncing calendar…", done: 0, total: 1 });
  assert.deepEqual(combineSyncIndicator({ label: "Loading inbox 1 of 3…", fraction: 0.4 }, tasks.values()), { label: "Loading inbox 1 of 3…", fraction: 0.4 });
  const shown = combineSyncIndicator({ label: "", fraction: 0 }, tasks.values());
  assert.equal(shown.label, "Finding calendar invites…");
  assert.ok(Math.abs(shown.fraction - 5 / 11) < 1e-9);
  assert.equal(tasks.set("invites", null), true);
  assert.equal(tasks.set("calendar", null), true);
  assert.deepEqual(combineSyncIndicator({ label: "", fraction: 0 }, tasks.values()), { label: "", fraction: 0 });
  tasks.set("x", { label: "Syncing calendar…", done: 0, total: 0 });
  assert.equal(combineSyncIndicator({ label: "", fraction: 0 }, tasks.values()).fraction, 0.02, "a just-started task is visible");
});

// ---------- spill vs push ordering ----------

test("mirror: a thread whose newer messages the window has not been sent is 'unsent' until the next push", () => {
  const mirror = new MailMirror();
  const c = conversation("c1");
  const v1 = [message("a")];
  const cache = (list: Message[] | undefined) => ({ conversations: [c], messages: list ? { c1: list } : {}, people: {}, gmailLabels: [] }) as unknown as MailCache;
  mirror.reset(cache(v1));
  assert.equal(mirror.unsent("c1", v1), false);
  const v2 = [message("a", { invite: invite() })];
  assert.equal(mirror.unsent("c1", v2), true, "spilling now would drop the invite update");
  const diff = mirror.advance(cache(v2));
  assert.equal(diff.messages.c1, v2);
  assert.equal(mirror.unsent("c1", v2), false);
  mirror.advance(cache(undefined));
  assert.equal(mirror.unsent("c1", v2), false, "window never got a body: nothing to protect");
});

// ---------- RSVP races ----------

test("rsvp: two quick answers go to Calendar in the order clicked, and the last one sticks", async () => {
  const patches: string[] = [];
  let first = true;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return new Response(JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: ME, self: true, responseStatus: "needsAction" }] }] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as { attendees: { responseStatus: string }[] };
    // The first PATCH is slow; without ordering the second would land first.
    if (first) {
      first = false;
      await new Promise((r) => setTimeout(r, 30));
    }
    patches.push(body.attendees[0]!.responseStatus);
    return new Response(JSON.stringify({ id: "ev1", attendees: [{ email: ME, self: true, responseStatus: body.attendees[0]!.responseStatus }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const { host, store, convs, msgs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  msgs.c1 = [message("a", { invite: invite() })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  const sync = new InviteSync(host);
  const [a, b] = await Promise.all([sync.rsvp({ uid: "uid-1", response: "accepted" }), sync.rsvp({ uid: "uid-1", response: "declined" })]);
  assert.deepEqual([a, b], [{ ok: true }, { ok: true }]);
  assert.deepEqual(patches, ["accepted", "declined"]);
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.response, "declined");
  assert.equal(convs[0].invite?.rsvp, "declined");
});

test("rsvp: a Calendar refresh that read 'needs action' before the user answered does not clear the answer", async () => {
  let releaseRead!: () => void;
  const readGate = new Promise<void>((r) => (releaseRead = r));
  let reads = 0;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      reads += 1;
      if (reads === 1) await readGate;
      return new Response(JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: ME, self: true, responseStatus: "needsAction" }] }] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as { attendees: { responseStatus: string }[] };
    return new Response(JSON.stringify({ id: "ev1", attendees: [{ email: ME, self: true, responseStatus: body.attendees[0]!.responseStatus }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const { host, store, convs, msgs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  msgs.c1 = [message("a", { invite: invite() })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  const sync = new InviteSync(host);
  const refresh = sync.refreshRsvps(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(await sync.rsvp({ uid: "uid-1", response: "accepted" }), { ok: true });
  releaseRead();
  await refresh;
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.response, "accepted");
  assert.equal(convs[0].invite?.rsvp, "accepted");
});


test("rsvp refresh: a matched copy with no self answer keeps the local answer; explicit needsAction clears it", async () => {
  let selfStatus: string | undefined = undefined;
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        items: [
          {
            id: "ev1",
            status: "confirmed",
            attendees: selfStatus ? [{ email: ME, self: true, responseStatus: selfStatus }] : [{ email: "boss@x.com", responseStatus: "accepted" }],
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const { host, store, convs, msgs, logs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  msgs.c1 = [message("a", { invite: invite() })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  store.putRsvp("uid-1", "", "accepted", "z8l", NOW);
  const sync = new InviteSync(host);
  await sync.refreshRsvps(true);
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.response, "accepted", "no self entry says nothing about the answer");
  assert.ok(logs.some((l) => l.includes("kept local answer")));
  selfStatus = "needsAction";
  await sync.refreshRsvps(true);
  assert.equal(store.rsvps(["uid-1"]).size, 0, "explicit needsAction clears");
  assert.ok(logs.some((l) => l.includes("cleared local answer")));
});

test("rsvp: an alias invite is answered as the alias attendee, verified, and logged", async () => {
  const patches: { email: string; responseStatus: string }[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return new Response(
        JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: "team@spotparking.com", self: true, responseStatus: "needsAction" }] }] }),
        { status: 200 },
      );
    }
    const body = JSON.parse(String(init?.body)) as { attendees: { email: string; responseStatus: string }[] };
    patches.push(body.attendees[0]!);
    return new Response(
      JSON.stringify({ id: "ev1", attendees: [{ email: "team@spotparking.com", self: true, responseStatus: body.attendees[0]!.responseStatus }] }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const { host, store, logs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  const result = await new InviteSync(host).rsvp({ uid: "uid-1", response: "accepted" });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(patches, [{ email: "team@spotparking.com", responseStatus: "accepted" }], "not the account email");
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.response, "accepted");
  assert.ok(logs.some((l) => l.includes("rsvp accepted saved") && l.includes("alias=yes") && l.includes("verified=yes")));
});

test("rsvp: a no-op PATCH surfaces an error and stores nothing", async () => {
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET" && String(_url).includes("iCalUID")) {
      return new Response(JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: "boss@x.com" }] }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "ev1", attendees: [{ email: ME, self: true, responseStatus: "needsAction" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const { host, store, logs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  const result = await new InviteSync(host).rsvp({ uid: "uid-1", response: "accepted" });
  assert.equal(result.ok, false);
  assert.match(result.ok === false ? (result.error ?? "") : "", /didn't save/);
  assert.equal(store.rsvps(["uid-1"]).size, 0, "no Going shown for an answer Google never took");
  assert.ok(logs.some((l) => l.includes("rsvp accepted failed")));
});

test("rsvp: answering one occurrence stores and stamps only that occurrence", async () => {
  const occurrence = invite({ recurrenceId: "20261217T210000Z", startMs: NOW + 7 * 86_400_000, endMs: NOW + 7 * 86_400_000 + 1_800_000 });
  const patchedIds: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "series_20261217T210000Z",
              status: "confirmed",
              recurringEventId: "series",
              originalStartTime: { dateTime: "2026-12-17T21:00:00Z" },
              start: { dateTime: new Date(occurrence.startMs).toISOString() },
              attendees: [{ email: ME, self: true, responseStatus: "needsAction" }],
            },
          ],
        }),
        { status: 200 },
      );
    }
    patchedIds.push(new URL(url).pathname);
    const body = JSON.parse(String(init?.body)) as { attendees: { responseStatus: string }[] };
    return new Response(
      JSON.stringify({ id: "series_20261217T210000Z", attendees: [{ email: ME, self: true, responseStatus: body.attendees[0]!.responseStatus }] }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const { host, store, convs, msgs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  msgs.c1 = [message("a", { invite: occurrence })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: occurrence }, NOW);
  const result = await new InviteSync(host).rsvp({
    uid: "uid-1",
    recurrenceId: "20261217T210000Z",
    startMs: occurrence.startMs,
    response: "declined",
  });
  assert.deepEqual(result, { ok: true });
  assert.match(patchedIds[0]!, /series_20261217T210000Z$/, "the instance is PATCHed, not the series master");
  assert.equal(store.rsvp("uid-1", "20261217T210000Z")?.response, "declined");
  assert.equal(store.rsvp("uid-1", ""), undefined, "the series answer is untouched");
  assert.equal(store.effectiveRsvp("uid-1", "20261217T210000Z")?.response, "declined");
  assert.equal(convs[0].invite?.rsvp, "declined");
  assert.equal(convs[0].invite?.recurrenceId, "20261217T210000Z");
});

test("rsvp refresh: an occurrence answer from Calendar lands on that occurrence only", async () => {
  const occurrence = invite({ recurrenceId: "20261217T210000Z", startMs: NOW + 7 * 86_400_000, endMs: NOW + 7 * 86_400_000 + 1_800_000 });
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        items: [
          {
            id: "series_20261217T210000Z",
            status: "confirmed",
            recurringEventId: "series",
            originalStartTime: { dateTime: "2026-12-17T21:00:00Z" },
            start: { dateTime: new Date(occurrence.startMs).toISOString() },
            attendees: [{ email: ME, self: true, responseStatus: "tentative" }],
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const { host, store, convs, msgs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE] });
  host.fetchImpl = fetchImpl;
  msgs.c1 = [message("a", { invite: occurrence })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: occurrence }, NOW);
  await new InviteSync(host).refreshRsvps(true);
  assert.equal(store.rsvp("uid-1", "20261217T210000Z")?.response, "tentative");
  assert.equal(store.rsvp("uid-1", ""), undefined);
  assert.equal(convs[0].invite?.rsvp, "tentative");
});
