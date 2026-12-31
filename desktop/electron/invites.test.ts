import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { cullStaleBodies, BODY_KEEP_MS } from "./bodyCull.js";
import { calendarAccess, calendarUpgradeScopes, CALENDAR_EVENTS_SCOPE, CALENDAR_READ_SCOPE } from "./calendarApi.js";
import { googleConfig } from "./config.js";
import { messageFace, withMessageFace } from "./conversationFace.js";
import { inviteFields } from "./gmailMap.js";
import { buildDayView, dayViewWindow, findEventByICalUID, rsvpOnCalendar, rsvpPatchBody } from "./inviteCalendar.js";
import { calendarParts, inviteSweepQuery, isCalendarFile, looksLikeInvite } from "./inviteDetect.js";
import { conversationInviteFace, inviteFaceOf, newerInvite, resolveInviteFace, sameInviteFace } from "./inviteFace.js";
import { GOOGLE_MEET_ICS, OUTLOOK_TEAMS_ICS } from "./inviteFixtures.js";
import { parseIcs } from "./inviteParse.js";
import { InviteScanner, INVITE_EAGER_DAYS, INVITE_RECENT_DAYS, sweepDays, type InviteCandidate } from "./inviteScan.js";
import { INVITE_SCHEMA, InviteStore } from "./inviteStore.js";
import { InviteSync, type InviteHost } from "./inviteSync.js";
import { mergeMessages } from "./messageMerge.js";
import type { GmailMessage } from "./gmailApi.js";
import type { Conversation, ConversationInvite, Message, MessageInvite } from "./types.js";

const ME = "ryan@spotparking.com";
const NOW = Date.parse("2026-12-10T15:00:00Z");
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

function invite(patch: Partial<MessageInvite> = {}): MessageInvite {
  return {
    uid: "uid-1",
    sequence: 0,
    method: "request",
    title: "Fees & Revenue Share · follow-up",
    startMs: NOW + 6 * 3_600_000,
    endMs: NOW + 6.75 * 3_600_000,
    provider: "meet",
    ...patch,
  };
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
    subject: "Invitation: Fees & Revenue Share · follow-up",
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

// ---------- detection ----------

test("detect: calendar senders, Content-Class, text/calendar and invite subjects are hints", () => {
  assert.equal(looksLikeInvite({ from: "Google Calendar <calendar-notification@google.com>" }), true);
  assert.equal(looksLikeInvite({ contentClass: "urn:content-classes:calendarmessage" }), true);
  assert.equal(looksLikeInvite({ contentType: 'multipart/alternative; method=REQUEST; boundary="x"' }), true);
  assert.equal(looksLikeInvite({ topMimeType: "text/calendar" }), true);
  assert.equal(looksLikeInvite({ subject: "Invitation: Board prep @ Mon Dec 14, 2026 9:30am - 10am (MST)" }), true);
  assert.equal(looksLikeInvite({ subject: "Updated invitation: Weekly sync" }), true);
  assert.equal(looksLikeInvite({ subject: "Canceled event: Lunch" }), true);
});

test("detect: the Dec 10 mailbox check's false positives are not invites", () => {
  assert.equal(looksLikeInvite({ subject: "Invitation to Collaborate on the Q1 deck" }), false);
  assert.equal(looksLikeInvite({ subject: "Ryan, you have a new invitation", from: "LinkedIn <invitations@linkedin.com>" }), false);
  assert.equal(looksLikeInvite({ subject: "You're invited to the temple celebration" }), false);
  assert.equal(looksLikeInvite({}), false);
});

test("detect: calendarParts finds unnamed inline text/calendar (Outlook/Teams) and named .ics", () => {
  const payload = {
    mimeType: "multipart/mixed",
    parts: [
      { partId: "0", mimeType: "multipart/alternative", parts: [
        { partId: "0.0", mimeType: "text/plain", body: { size: 5, data: b64("hello") } },
        { partId: "0.1", mimeType: "text/calendar", filename: "", body: { size: 900, data: b64(OUTLOOK_TEAMS_ICS) } },
      ] },
      { partId: "1", mimeType: "application/ics", filename: "invite.ics", body: { size: 900, attachmentId: "att-1" } },
    ],
  };
  const parts = calendarParts(payload as never);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].mimeType, "text/calendar");
  assert.ok(parts[0].data, "inline data first");
  assert.equal(parts[0].filename, undefined);
  assert.equal(parts[1].attachmentId, "att-1");
  assert.deepEqual(calendarParts(undefined), []);
});

test("detect: sweep query is the authoritative filename search, clamped", () => {
  assert.equal(inviteSweepQuery(120), "(filename:ics OR filename:vcs) newer_than:120d");
  assert.equal(inviteSweepQuery(0), "(filename:ics OR filename:vcs) newer_than:1d");
  assert.equal(inviteSweepQuery(99999), "(filename:ics OR filename:vcs) newer_than:3650d");
  assert.equal(isCalendarFile({ filename: "invite.ics" }), true);
  assert.equal(isCalendarFile({ filename: "x.pdf", mimeType: "text/calendar" }), true);
  assert.equal(isCalendarFile({ filename: "x.pdf", mimeType: "application/pdf" }), false);
});

test("gmailMap: an unnamed inline text/calendar part sets the invite; a named attachment leaves a hint", () => {
  const inline: GmailMessage = {
    id: "m1",
    threadId: "t1",
    payload: { mimeType: "multipart/alternative", parts: [{ partId: "1", mimeType: "text/calendar", filename: "", body: { size: 1, data: b64(GOOGLE_MEET_ICS) } }] },
  } as GmailMessage;
  const a = inviteFields(inline, {}, ME);
  assert.ok(a.invite);
  assert.equal(a.invite!.provider, "meet");
  const named: GmailMessage = {
    id: "m2",
    threadId: "t2",
    payload: { mimeType: "multipart/mixed", parts: [{ partId: "1", mimeType: "application/ics", filename: "invite.ics", body: { size: 1, attachmentId: "att" } }] },
  } as GmailMessage;
  assert.deepEqual(inviteFields(named, {}, ME), { inviteHint: { via: "part", attachmentId: "att" } });
  const bare: GmailMessage = { id: "m3", threadId: "t3", payload: { mimeType: "text/plain" } } as GmailMessage;
  assert.deepEqual(inviteFields(bare, { subject: "Invitation: Sync" }, ME), { inviteHint: { via: "headers" } });
  assert.deepEqual(inviteFields(bare, { subject: "Lunch?" }, ME), {});
});

test("config: fresh sign-in asks for calendar.events with Gmail", () => {
  assert.ok(googleConfig.scopes.includes("https://www.googleapis.com/auth/calendar.events"));
  assert.ok(googleConfig.scopes.includes("https://www.googleapis.com/auth/gmail.modify") || googleConfig.scopes.some((s) => s.includes("gmail")));
  assert.equal(calendarAccess(googleConfig.scopes), "events");
});

test("calendar access: readonly reads, events RSVPs, upgrade asks only for what is missing", () => {
  assert.equal(calendarAccess([]), "none");
  assert.equal(calendarAccess(null), "none");
  assert.equal(calendarAccess([CALENDAR_READ_SCOPE]), "read");
  assert.equal(calendarAccess([CALENDAR_EVENTS_SCOPE]), "events");
  assert.equal(calendarAccess(["https://www.googleapis.com/auth/calendar"]), "events");
  assert.deepEqual(calendarUpgradeScopes([]), [CALENDAR_EVENTS_SCOPE]);
  assert.deepEqual(calendarUpgradeScopes([CALENDAR_READ_SCOPE]), [CALENDAR_EVENTS_SCOPE]);
  assert.deepEqual(calendarUpgradeScopes([CALENDAR_EVENTS_SCOPE]), []);
});

// ---------- faces ----------

test("face: state from method, sequence and status; rsvp from PARTSTAT", () => {
  assert.equal(inviteFaceOf(invite()).state, "request");
  assert.equal(inviteFaceOf(invite({ sequence: 2 })).state, "updated");
  assert.equal(inviteFaceOf(invite({ method: "cancel" })).state, "canceled");
  assert.equal(inviteFaceOf(invite({ status: "cancelled" })).state, "canceled");
  assert.equal(inviteFaceOf(invite({ method: "reply", replyFrom: "a@b.com", replyPartstat: "accepted" })).state, "reply");
  assert.equal(inviteFaceOf(invite({ selfPartstat: "accepted" })).rsvp, "accepted");
  assert.equal(inviteFaceOf(invite({ selfPartstat: "needsAction" })).rsvp, undefined);
  assert.equal(newerInvite(invite({ sequence: 1 }), invite({ sequence: 0 })).sequence, 1);
  assert.equal(newerInvite(invite({ dtstampMs: 1 }), invite({ dtstampMs: 2 })).dtstampMs, 2);
});

test("face: an update that moved the event remembers where it was (row says 9:00 → 11:00 AM)", () => {
  const before = invite({ startMs: NOW, endMs: NOW + 1_800_000 });
  const after = invite({ sequence: 1, startMs: NOW + 7_200_000, endMs: NOW + 9_000_000 });
  const face = conversationInviteFace([message("a", { invite: before }), message("b", { invite: after })]);
  assert.equal(face?.state, "updated");
  assert.equal(face?.startMs, after.startMs);
  assert.equal(face?.prevStartMs, before.startMs);
  // Same time, new sequence (a description edit): nothing to strike through.
  const same = conversationInviteFace([message("a", { invite: before }), message("b", { invite: { ...before, sequence: 1 } })]);
  assert.equal(same?.prevStartMs, undefined);
  // Drafts never count.
  assert.equal(conversationInviteFace([message("a", { invite: before, isDraft: true })]), undefined);
});

test("face: resolve folds a newer copy from another thread and the Calendar answer", () => {
  const face = inviteFaceOf(invite());
  const moved = resolveInviteFace(face, invite({ sequence: 1, startMs: NOW + 1e7, endMs: NOW + 1.1e7 }), undefined);
  assert.equal(moved.state, "updated");
  assert.equal(moved.startMs, NOW + 1e7);
  assert.equal(moved.prevStartMs, face.startMs);
  const canceled = resolveInviteFace(face, invite({ method: "cancel", sequence: 2 }), "accepted");
  assert.equal(canceled.state, "canceled");
  assert.equal(canceled.rsvp, "accepted");
  const answered = resolveInviteFace(face, undefined, "tentative");
  assert.equal(answered.rsvp, "tentative");
  assert.equal(resolveInviteFace(face, undefined, undefined), face, "same object when nothing changes");
  assert.equal(sameInviteFace(face, { ...face }), true);
  assert.equal(sameInviteFace(face, { ...face, prevStartMs: 1 }), false);
});

test("conversation face: the invite's .ics is not counted as a file, other files are", () => {
  const files = [
    { id: "f1", filename: "invite.ics", mimeType: "text/calendar", byteCount: 1 },
    { id: "f2", filename: "agenda.pdf", mimeType: "application/pdf", byteCount: 1 },
  ] as unknown as Message["attachments"];
  const face = messageFace([message("a", { invite: invite(), attachments: files })]);
  assert.equal(face.attachmentCount, 1);
  assert.equal(face.invite?.uid, "uid-1");
  // Without a parsed invite the .ics is just a file.
  assert.equal(messageFace([message("a", { attachments: files })]).attachmentCount, 2);
});

test("conversation face: a restamp keeps the folded answer and cancel instead of flickering", () => {
  const msgs = [message("a", { invite: invite() })];
  const stamped = withMessageFace(conversation("c1", { invite: { ...inviteFaceOf(invite()), rsvp: "accepted" } }), msgs);
  assert.equal(stamped.invite?.rsvp, "accepted");
  const canceled = withMessageFace(conversation("c1", { invite: { ...inviteFaceOf(invite()), state: "canceled" } }), msgs);
  assert.equal(canceled.invite?.state, "canceled");
});

test("merge and cull keep a parsed invite", () => {
  const full = message("a", { invite: invite() });
  const partial = message("a", { isPartial: true, body: "snippet" });
  const merged = mergeMessages([full], [partial]);
  assert.equal(merged[0].invite?.uid, "uid-1");
  // A full refetch whose .ics is a named attachment (no inline data) keeps it too.
  const refetch = mergeMessages([full], [message("a", { body: "full again" })], true);
  assert.equal(refetch[0].invite?.uid, "uid-1");
  const old = { ...full, sentAt: new Date(NOW - BODY_KEEP_MS - 60_000).toISOString(), body: "x".repeat(2000) };
  const culled = cullStaleBodies({ c1: [old] }, NOW);
  assert.equal((culled.c1![0] as Message).invite?.uid, "uid-1");
  assert.equal(culled.c1![0].isPartial, true);
});

// ---------- store ----------

test("store: invites, scan ledger, rsvps and meta round-trip in SQLite", () => {
  const store = memoryStore();
  store.put({ gmailMessageID: "g1", conversationID: "c1", gmailThreadID: "t1", invite: invite() }, NOW);
  store.put({ gmailMessageID: "g2", conversationID: "c2", gmailThreadID: "t2", invite: invite({ sequence: 1, startMs: NOW + 9e6, endMs: NOW + 1e7 }) }, NOW);
  assert.equal(store.forMessages(["g1", "gx"]).get("g1")?.invite.uid, "uid-1");
  assert.equal(store.latest("uid-1")?.sequence, 1);
  assert.deepEqual(store.conversationsFor("uid-1").sort(), ["c1", "c2"]);
  assert.ok(store.scanned(["g1", "g2", "g3"]).has("g1"), "put marks the message scanned");
  store.markScanned([{ gmailMessageID: "g3", conversationID: "c3" }], "none", NOW);
  assert.deepEqual([...store.scanned(["g1", "g3", "g4"])].sort(), ["g1", "g3"]);
  store.putRsvp("uid-1", "", "accepted", "z8l", NOW);
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.response, "accepted");
  store.clearRsvp("uid-1");
  assert.equal(store.rsvps(["uid-1"]).size, 0);
  assert.equal(store.upcoming(NOW, 10).length, 1, "one row per UID");
  store.setMeta("k", "v");
  store.setMeta("k", "w");
  assert.equal(store.meta("k"), "w");
  store.dropConversation("c1");
  assert.deepEqual(store.conversationsFor("uid-1"), ["c2"]);
  assert.equal(store.scanned(["g1"]).size, 0, "a dropped thread scans again if it returns");
});

// ---------- scanner ----------

function scanDeps(store: InviteStore, messages: Record<string, GmailMessage>, extra: Partial<ConstructorParameters<typeof InviteScanner>[0]> = {}) {
  const fetched: string[] = [];
  const parsed: string[] = [];
  const deps = {
    store,
    fetchMessage: async (id: string) => {
      fetched.push(id);
      const m = messages[id];
      if (!m) throw new Error("404 not found");
      return m;
    },
    fetchAttachment: async () => ({ data: b64(GOOGLE_MEET_ICS) }),
    selfEmails: () => [ME],
    now: () => NOW,
    blocked: () => false,
    onParsed: (rows: { gmailMessageID: string }[]) => parsed.push(...rows.map((r) => r.gmailMessageID)),
    isRetryable: (error: unknown) => error instanceof Error && /quota/.test(error.message),
    ...extra,
  };
  return { deps, fetched, parsed };
}

const gm = (id: string, ics?: string, attachmentId?: string): GmailMessage =>
  ({
    id,
    threadId: `t-${id}`,
    payload: {
      mimeType: "multipart/mixed",
      parts: ics || attachmentId ? [{ partId: "1", mimeType: "text/calendar", filename: attachmentId ? "invite.ics" : "", body: { size: 1, ...(ics ? { data: b64(ics) } : {}), ...(attachmentId ? { attachmentId } : {}) } }] : [{ partId: "1", mimeType: "text/plain", body: { size: 1, data: b64("hi") } }],
    },
  }) as GmailMessage;

test("scanner: eager first, dedupes, records non-invites so they are never fetched twice", async () => {
  const store = memoryStore();
  const { deps, fetched, parsed } = scanDeps(store, { a: gm("a", GOOGLE_MEET_ICS), b: gm("b"), c: gm("c", undefined, "att-c") });
  const scanner = new InviteScanner(deps);
  const c = (id: string, priority: InviteCandidate["priority"]): InviteCandidate => ({ gmailMessageID: id, gmailThreadID: `t-${id}`, conversationID: `c-${id}`, priority });
  assert.equal(scanner.enqueue([c("b", "lazy"), c("a", "eager"), c("a", "eager")]), 2);
  assert.equal(scanner.enqueue([c("c", "lazy"), c("b", "eager")]), 1, "b upgrades to eager, not added twice");
  await scanner.run();
  assert.deepEqual(fetched.slice(0, 2).sort(), ["a", "b"], "eager ones first");
  assert.equal(fetched[2], "c");
  assert.deepEqual(parsed.sort(), ["a", "c"], "named .ics read through attachments.get");
  assert.equal(scanner.enqueue([c("a", "eager"), c("b", "eager"), c("c", "lazy")]), 0, "all in the ledger now");
});

test("scanner: quota errors pause without marking; missing messages are marked none", async () => {
  const store = memoryStore();
  let quota = true;
  const { deps } = scanDeps(store, { a: gm("a", GOOGLE_MEET_ICS) });
  const scanner = new InviteScanner({
    ...deps,
    fetchMessage: async (id) => {
      if (id === "gone") throw new Error("404 not found");
      if (quota) throw new Error("quota exceeded");
      return gm(id, GOOGLE_MEET_ICS);
    },
  });
  scanner.enqueue([{ gmailMessageID: "a", gmailThreadID: "t", conversationID: "c", priority: "eager" }]);
  await scanner.run();
  assert.equal(scanner.pending, 1, "kept for later");
  assert.equal(store.scanned(["a"]).size, 0);
  quota = false;
  scanner.enqueue([{ gmailMessageID: "gone", gmailThreadID: "t", conversationID: "c", priority: "eager" }]);
  await scanner.run();
  assert.equal(scanner.pending, 0);
  assert.ok(store.scanned(["gone"]).has("gone"));
  assert.equal(store.forMessages(["a"]).get("a")?.invite.provider, "meet");
});

test("scanner: sweep window is the eager window once per scan version, then a few days", () => {
  assert.equal(sweepDays(null, null, NOW), INVITE_EAGER_DAYS);
  assert.equal(sweepDays("1", NOW - 3_600_000, NOW), INVITE_RECENT_DAYS);
  assert.equal(sweepDays("1", NOW - 10 * 86_400_000, NOW), 11);
  assert.equal(sweepDays("0", NOW - 3_600_000, NOW), INVITE_EAGER_DAYS);
});

// ---------- calendar ----------

test("day view: hour-aligned 4h window; conflicts are busy overlaps; declined, free and self are not", () => {
  const start = Date.parse("2026-12-10T21:00:00Z");
  const end = start + 45 * 60_000;
  const win = dayViewWindow(start, end);
  assert.equal(win.endMs - win.startMs, 4 * 3_600_000);
  assert.equal(win.startMs % 3_600_000, 0);
  assert.equal(win.startMs, start - 2 * 3_600_000);
  const long = dayViewWindow(start, start + 3 * 3_600_000);
  assert.equal(long.endMs - long.startMs, 6 * 3_600_000, "a 3 h invite keeps an hour after it");
  assert.equal(dayViewWindow(start, start + 20 * 3_600_000).endMs - dayViewWindow(start, start + 20 * 3_600_000).startMs, 8 * 3_600_000);
  const iso = (ms: number) => new Date(ms).toISOString();
  const row = (id: string, s: number, e: number, patch = {}) => ({ id, title: id, start: iso(s), end: iso(e), attendees: [], ...patch });
  const view = buildDayView(
    [
      row("sync", start + 30 * 60_000, start + 75 * 60_000),
      row("self", start, end, { iCalUID: "uid-1" }),
      row("declined", start, end, { responseStatus: "declined" }),
      row("free", start, end, { transparent: true }),
      row("lunch", start - 2 * 3_600_000, start - 75 * 60_000),
      row("tomorrow", start + 86_400_000, start + 86_400_000 + 1),
    ],
    { uid: "uid-1", startMs: start, endMs: end },
  );
  const byId = Object.fromEntries(view.blocks.map((b) => [b.id, b]));
  assert.equal(byId.sync.conflict, true);
  assert.equal(byId.self.self, true);
  assert.equal(byId.self.conflict, undefined);
  assert.equal(byId.declined, undefined);
  assert.equal(byId.free.conflict, undefined);
  assert.equal(byId.lunch.conflict, undefined);
  assert.equal(byId.tomorrow, undefined);
});

test("rsvp: PATCH body changes only the user's own answer", () => {
  assert.deepEqual(rsvpPatchBody(" Ryan@SpotParking.com ", "accepted"), { attendeesOmitted: true, attendees: [{ email: ME, responseStatus: "accepted" }] });
});

test("findEventByICalUID reads the user's own answer", async () => {
  let asked = "";
  const fetchImpl = (async (url: string) => {
    asked = url;
    return new Response(JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: "x@y.com", responseStatus: "accepted" }, { email: ME, self: true, responseStatus: "tentative" }] }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const match = await findEventByICalUID("tok", "uid-1", fetchImpl);
  assert.deepEqual(match, { id: "ev1", responseStatus: "tentative", status: "confirmed", selfEmail: ME });
  assert.equal(new URL(asked).searchParams.get("iCalUID"), "uid-1");
  assert.equal(new URL(asked).searchParams.get("showHiddenInvitations"), "true", "hidden invitations are found");
});

// ---------- sync (fake host) ----------

function fakeHost(opts: { scopes?: string[]; fetchImpl?: typeof fetch } = {}) {
  const store = memoryStore();
  const convs: Conversation[] = [conversation("c1")];
  const msgs: Record<string, Message[]> = { c1: [message("a")] };
  let commits = 0;
  const host: InviteHost = {
    live: () => true,
    blocked: () => false,
    conversations: () => convs,
    messagesOf: (id) => msgs[id] ?? [],
    replaceMessages: (id, list) => {
      msgs[id] = list;
      const i = convs.findIndex((c) => c.id === id);
      convs[i] = withMessageFace(convs[i], list);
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
      messageParts: async (id) => gm(id, GOOGLE_MEET_ICS),
      attachment: async () => ({}),
      messageIdPage: async () => ({ messages: [] }),
    },
    isRetryable: () => false,
    noteError: () => {},
    fetchImpl: opts.fetchImpl,
    now: () => NOW,
  };
  return { host, store, convs, msgs, commits: () => commits };
}

test("sync: an ingested message with an inline invite is stored and stamps the row", () => {
  const { host, store, convs, msgs } = fakeHost();
  msgs.c1 = [message("a", { invite: parseIcs(GOOGLE_MEET_ICS, { selfEmails: [ME] })! })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  const sync = new InviteSync(host);
  sync.noteIngest(["c1"]);
  assert.equal(store.forMessages(["g-a"]).size, 1);
  assert.equal(convs[0].invite?.provider, "meet");
});

test("sync: a re-synced message without its invite gets it back from the table", () => {
  const { host, store, convs, msgs } = fakeHost();
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  const sync = new InviteSync(host);
  sync.noteIngest(["c1"]);
  assert.equal(msgs.c1[0].invite?.uid, "uid-1");
  assert.equal(convs[0].invite?.uid, "uid-1");
});

test("sync: a cancel seen in another thread cancels this row", () => {
  const { host, store, convs, msgs } = fakeHost();
  msgs.c1 = [message("a", { invite: invite() })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  store.put({ gmailMessageID: "g-z", conversationID: "c9", gmailThreadID: "t-c9", invite: invite({ method: "cancel", sequence: 3 }) }, NOW);
  new InviteSync(host).restamp(["c1"]);
  assert.equal(convs[0].invite?.state, "canceled");
});

test("sync: RSVP without calendar.events asks for the upgrade; bad requests are refused", async () => {
  const { host } = fakeHost({ scopes: [CALENDAR_READ_SCOPE] });
  const sync = new InviteSync(host);
  assert.deepEqual(await sync.rsvp({ uid: "uid-1", response: "accepted" }), { ok: false, needsGrant: true });
  assert.deepEqual(await sync.rsvp({ uid: "uid-1", response: "maybe" }), { ok: false, error: "Bad request" });
  assert.deepEqual(await sync.rsvp(null), { ok: false, error: "Bad request" });
});

test("sync: RSVP finds the event by iCalUID, PATCHes with sendUpdates=all and stamps Going", async () => {
  const calls: { url: string; method: string; body?: string }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
    if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ items: [{ id: "ev1", status: "confirmed", attendees: [{ email: ME, self: true, responseStatus: "needsAction" }] }] }), { status: 200 });
    return new Response(JSON.stringify({ id: "ev1", attendees: [{ email: ME, self: true, responseStatus: "accepted" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const { host, store, convs, msgs } = fakeHost({ scopes: [CALENDAR_EVENTS_SCOPE], fetchImpl });
  msgs.c1 = [message("a", { invite: invite() })];
  convs[0] = withMessageFace(convs[0], msgs.c1);
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: invite() }, NOW);
  const result = await new InviteSync(host).rsvp({ uid: "uid-1", response: "accepted" });
  assert.deepEqual(result, { ok: true });
  const patch = calls.find((c) => c.method === "PATCH")!;
  assert.equal(new URL(patch.url).searchParams.get("sendUpdates"), "all");
  assert.match(new URL(patch.url).pathname, /\/events\/ev1$/);
  assert.deepEqual(JSON.parse(patch.body!), { attendeesOmitted: true, attendees: [{ email: ME, responseStatus: "accepted" }] });
  assert.equal(store.rsvps(["uid-1"]).get("uid-1")?.source, "z8l");
  assert.equal(convs[0].invite?.rsvp, "accepted");
});

test("sync: day view needs a Calendar scope and validates the request", async () => {
  const none = new InviteSync(fakeHost().host);
  assert.deepEqual(await none.dayView({ uid: "u", startMs: NOW, endMs: NOW + 1 }), { access: "none" });
  assert.equal((await none.dayView({ uid: "u", startMs: NOW, endMs: NOW + 5 * 86_400_000 })).error, "Bad request");
  const fetchImpl = (async () => new Response(JSON.stringify({ items: [] }), { status: 200 })) as unknown as typeof fetch;
  const read = new InviteSync(fakeHost({ scopes: [CALENDAR_READ_SCOPE], fetchImpl }).host);
  const result = await read.dayView({ uid: "u", startMs: NOW, endMs: NOW + 1_800_000 });
  assert.equal(result.access, "read");
  assert.deepEqual(result.view?.blocks, []);
});

test("sync: opening a thread puts a stored invite back on a message that lost it", () => {
  const { host, store, convs, msgs, commits } = fakeHost();
  const parsed = invite();
  store.put({ gmailMessageID: "g-a", conversationID: "c1", gmailThreadID: "t-c1", invite: parsed }, NOW);
  store.markScanned([{ gmailMessageID: "g-a", conversationID: "c1" }], "invite", NOW);
  convs[0] = { ...convs[0], invite: { uid: parsed.uid, title: parsed.title, provider: parsed.provider, startMs: parsed.startMs, endMs: parsed.endMs, state: "request" } };
  msgs.c1 = [message("a", { attachments: [{ id: "f", filename: "invite.ics", mimeType: "text/calendar", byteCount: 1 }] as unknown as Message["attachments"] })];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  assert.equal(msgs.c1[0].invite?.uid, "uid-1");
  assert.equal(commits(), 1);
  assert.equal(sync.scanner.pending, 0);
});

test("sync: opening a thread that reads like an invite scans it right away", async () => {
  const { host, convs, msgs } = fakeHost();
  msgs.c1 = [message("a", { attachments: [{ id: "f", filename: "invite.ics", mimeType: "text/calendar", byteCount: 1 }] as unknown as Message["attachments"] })];
  const sync = new InviteSync(host);
  sync.noteOpen("c1");
  await sync.scanner.run();
  assert.equal(msgs.c1[0].invite?.provider, "meet");
  assert.equal(convs[0].invite?.provider, "meet");
  // A thread that does not look like an invite costs nothing.
  const other = fakeHost();
  other.convs[0] = conversation("c1", { subject: "Lunch?" });
  const quiet = new InviteSync(other.host);
  quiet.noteOpen("c1");
  assert.equal(quiet.scanner.pending, 0);
});

void (null as unknown as ConversationInvite);


test("findEventByICalUID prefers the copy where the user is an attendee, with that copy's email", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        items: [
          { id: "organizer-copy", status: "confirmed", attendees: [{ email: "boss@x.com", responseStatus: "accepted" }] },
          { id: "my-copy", status: "confirmed", attendees: [{ email: "alias@spotparking.com", self: true, responseStatus: "needsAction" }] },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const match = await findEventByICalUID("tok", "uid-1", fetchImpl);
  assert.equal(match?.id, "my-copy");
  assert.equal(match?.selfEmail, "alias@spotparking.com");
  assert.equal(match?.responseStatus, "needsAction");
});

test("findEventByICalUID with a RECURRENCE-ID matches only that occurrence, never the series", async () => {
  let asked = "";
  const fetchImpl = (async (url: string) => {
    asked = url;
    return new Response(
      JSON.stringify({
        items: [
          {
            id: "series_20261210T210000Z",
            status: "confirmed",
            recurringEventId: "series",
            originalStartTime: { dateTime: "2026-12-10T21:00:00Z" },
            start: { dateTime: "2026-12-10T21:00:00Z" },
            attendees: [{ email: ME, self: true, responseStatus: "accepted" }],
          },
          {
            id: "series_20261217T210000Z",
            status: "confirmed",
            recurringEventId: "series",
            originalStartTime: { dateTime: "2026-12-17T21:00:00Z" },
            start: { dateTime: "2026-12-17T22:00:00Z" },
            attendees: [{ email: ME, self: true, responseStatus: "needsAction" }],
          },
        ],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const match = await findEventByICalUID("tok", "uid-1", fetchImpl, {
    recurrenceId: "20261217T210000Z",
    startMs: Date.parse("2026-12-17T22:00:00Z"),
  });
  assert.equal(match?.id, "series_20261217T210000Z", "the moved occurrence, by its original start");
  assert.equal(match?.responseStatus, "needsAction");
  const params = new URL(asked).searchParams;
  assert.equal(params.get("singleEvents"), "true");
  assert.equal(params.get("showHiddenInvitations"), "true");
  assert.ok(params.get("timeMin") && params.get("timeMax"), "windowed around the occurrence");
  const none = await findEventByICalUID("tok", "uid-1", fetchImpl, { recurrenceId: "20261224T210000Z" });
  assert.equal(none, null, "no exact occurrence means no match, not the series");
});

test("rsvpOnCalendar verifies the answer landed; a 200 no-op is an error", async () => {
  const calls: string[] = [];
  const noop = (async (_url: string, init?: RequestInit) => {
    calls.push(init?.method ?? "GET");
    // PATCH "succeeds" but the read-back still says needsAction: the email was not an attendee.
    return new Response(JSON.stringify({ id: "ev1", attendees: [{ email: ME, self: true, responseStatus: "needsAction" }] }), { status: 200 });
  }) as unknown as typeof fetch;
  await assert.rejects(rsvpOnCalendar("tok", "ev1", ME, "accepted", noop), /didn't save/);
  assert.deepEqual(calls, ["PATCH", "GET"], "one read-back before giving up");
  const applied = (async () =>
    new Response(JSON.stringify({ id: "ev1", attendees: [{ email: "alias@spotparking.com", self: true, responseStatus: "declined" }] }), {
      status: 200,
    })) as unknown as typeof fetch;
  await rsvpOnCalendar("tok", "ev1", "alias@spotparking.com", "declined", applied);
});
