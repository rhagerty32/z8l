import test from "node:test";
import assert from "node:assert/strict";
import { judgeThread, matchSpace, selfSet, eventInSpace } from "./spaceMatch.ts";
import { splitRoster } from "./spacePeople.ts";
import { openLoops, askToTask, isCalendarInvite, withoutClosed, DAY_MS } from "./spaceLoops.ts";
import { buildTimeline, meetingPlace, parseInviteSubject, recapSource, groupTimeline } from "./spaceTimeline.ts";
import { collectFiles, filterCounts, fileKind } from "./spaceFiles.ts";
import { extractTopics } from "./spaceTopics.ts";
import { ME, conv, msg, rules } from "./spaceTestKit.ts";
import type { GmailLabel } from "../types";

const self = selfSet([ME]);
const NOW = Date.parse("2026-12-09T17:00:00.000Z");
const labels: GmailLabel[] = [{ id: "L1", name: "Clients/EPGS" } as GmailLabel];

test("domain, email and subdomain rules pull threads in; self never counts", () => {
  const r = rules({ domains: ["evolutionpgs.com"], emails: ["marcus@gmail.com"] });
  assert.equal(judgeThread(conv("a", { participantEmails: ["carly@evolutionpgs.com", ME] }), undefined, r, [], self).kind, "in");
  assert.equal(judgeThread(conv("b", { participantEmails: ["ops@mail.evolutionpgs.com"] }), undefined, r, [], self).kind, "in");
  assert.equal(judgeThread(conv("c", { participantEmails: ["Marcus <marcus@gmail.com>"] }), undefined, r, [], self).kind, "in");
  assert.equal(judgeThread(conv("d", { participantEmails: [ME] }), undefined, r, [], self).kind, "out");
  assert.equal(judgeThread(conv("e", { participantEmails: ["x@other.com"] }), undefined, r, [], self).kind, "out");
});

test("loaded headers count: a CC'd member brings the thread in", () => {
  const r = rules({ domains: ["evolutionpgs.com"] });
  const c = conv("a", { participantEmails: ["x@other.com"] });
  const m = [msg("1", "a", "x@other.com", [ME, "carly@evolutionpgs.com"], "2026-12-01T00:00:00Z")];
  assert.equal(judgeThread(c, m, r, [], self).kind, "in");
});

test("exclusions always win, even over a keyword rule", () => {
  const r = rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@evolutionpgs.com"], keywordRules: [{ kind: "subject", value: "RevPASS" }] });
  const onlyBot = conv("a", { participantEmails: ["noreply@evolutionpgs.com"], subject: "RevPASS invoice" });
  const v = judgeThread(onlyBot, undefined, r, [], self);
  assert.equal(v.kind, "excluded");
  const mixed = conv("b", { participantEmails: ["noreply@evolutionpgs.com", "carly@evolutionpgs.com"] });
  assert.equal(judgeThread(mixed, undefined, r, [], self).kind, "in");
});

test("keyword and label rules pull in personal addresses", () => {
  const r = rules({ keywordRules: [{ kind: "label", value: "EPGS" }, { kind: "keyword", value: "new bern" }] });
  assert.deepEqual(judgeThread(conv("a", { participantEmails: ["p@gmail.com"], userLabelIDs: ["L1"] }), undefined, r, labels, self), { kind: "in", via: "keyword" });
  assert.equal(judgeThread(conv("b", { participantEmails: ["p@gmail.com"], preview: "About the New Bern pilot" }), undefined, r, labels, self).kind, "in");
  assert.equal(judgeThread(conv("c", { participantEmails: ["p@gmail.com"] }), undefined, r, labels, self).kind, "out");
});

test("trash and spam never match; matchSpace sorts newest first and counts exclusions", () => {
  const r = rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@evolutionpgs.com"] });
  const res = matchSpace({ rules: r }, {
    conversations: [
      conv("old", { participantEmails: ["carly@evolutionpgs.com"], lastMessageAt: "2026-11-01T00:00:00Z" }),
      conv("new", { participantEmails: ["carly@evolutionpgs.com"], lastMessageAt: "2026-12-01T00:00:00Z" }),
      conv("trash", { participantEmails: ["carly@evolutionpgs.com"], mailbox: "trash" }),
      conv("bot", { participantEmails: ["noreply@evolutionpgs.com"] }),
    ],
    messages: {},
    people: {},
    gmailLabels: [],
    self: [ME],
    events: [
      { id: "e1", title: "EPGS sync", start: "2026-12-10T21:00:00Z", end: "2026-12-10T21:45:00Z", attendees: ["carly@evolutionpgs.com", ME] },
      { id: "e2", title: "Dentist", start: "2026-12-10T15:00:00Z", end: "2026-12-10T16:00:00Z", attendees: [ME] },
    ],
  });
  assert.deepEqual(res.threads.map((t) => t.id), ["new", "old"]);
  assert.deepEqual(res.excluded, [{ rule: "noreply@evolutionpgs.com", threads: 1 }]);
  assert.deepEqual(res.meetings.map((e) => e.id), ["e1"]);
});

test("a read mark keeps the same space members", () => {
  const r = rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@evolutionpgs.com"] });
  const source = {
    conversations: [
      conv("old", { participantEmails: ["carly@evolutionpgs.com"], lastMessageAt: "2026-11-01T00:00:00Z", unread: true }),
      conv("new", { participantEmails: ["carly@evolutionpgs.com"], lastMessageAt: "2026-12-01T00:00:00Z", unread: true }),
      conv("bot", { participantEmails: ["noreply@evolutionpgs.com"], unread: true }),
    ],
    messages: {},
    people: {},
    gmailLabels: [],
    self: [ME],
  };
  const first = matchSpace({ rules: r }, source);
  const read = { ...source.conversations[1]!, unread: false };
  const next = matchSpace({ rules: r }, { ...source, conversations: [source.conversations[0]!, read, source.conversations[2]!] });
  assert.deepEqual(next.threads.map((thread) => thread.id), ["new", "old"]);
  assert.equal(next.threads[0]?.unread, false);
  assert.deepEqual(next.excluded, first.excluded);
  assert.equal(next.excludedThreads, first.excludedThreads);
});

test("cancelled events are not meetings", () => {
  const r = rules({ domains: ["evolutionpgs.com"] });
  assert.equal(eventInSpace({ id: "x", title: "t", start: "", end: "", attendees: ["a@evolutionpgs.com"], status: "cancelled" }, r, self), false);
});

test("split roster: members by rule, outsiders looped in, muted and bots left out", () => {
  const r = rules({ domains: ["evolutionpgs.com"], emails: ["marcus@gmail.com", "never@mailed.com"], exclusions: ["billing@evolutionpgs.com"] });
  const threads = [
    conv("t1", { participantEmails: ["carly@evolutionpgs.com", ME, "priya@hilton.com", "muted@x.com"], lastMessageAt: "2026-12-09T10:00:00Z" }),
    conv("t2", { participantEmails: ["carly@evolutionpgs.com", "billing@evolutionpgs.com", "executive-assistant@e.read.ai"], lastMessageAt: "2026-12-01T10:00:00Z" }),
  ];
  const messages = {
    t1: [
      msg("1", "t1", "carly@evolutionpgs.com", [ME], "2026-12-08T10:00:00Z", "", { fromName: "Carly Ruiz" }),
      msg("2", "t1", "carly@evolutionpgs.com", [ME, "priya@hilton.com"], "2026-12-09T10:00:00Z"),
    ],
  };
  const roster = splitRoster({ rules: r, muted: ["muted@x.com"], threads, messages, people: {}, self });
  const members = Object.fromEntries(roster.members.map((m) => [m.email, m]));
  assert.equal(members["carly@evolutionpgs.com"].threads, 2);
  assert.equal(members["carly@evolutionpgs.com"].name, "Carly Ruiz");
  assert.equal(members["never@mailed.com"].threads, 0);
  assert.equal(members["never@mailed.com"].lastContact, null);
  assert.equal(members["billing@evolutionpgs.com"], undefined);
  assert.deepEqual(roster.outsiders.map((o) => o.email), ["priya@hilton.com"]);
  assert.equal(roster.outsiders[0].loopedInBy, "Carly Ruiz");
});

test("open loops: their question -> you owe; your question or their dated promise -> they owe; bots and drafts never", () => {
  const threads = [
    conv("ask", { participantEmails: ["carly@evolutionpgs.com"], subject: "Rev-share model" }),
    conv("mine", { participantEmails: ["ashley@evolutionpgs.com"], subject: "Signed portal fee schedule" }),
    conv("promise", { participantEmails: ["lorenzo@evolutionpgs.com"], subject: "Install date" }),
    conv("bot", { participantEmails: ["noreply@evolutionpgs.com"], subject: "Invoice" }),
    conv("draft", { participantEmails: ["carly@evolutionpgs.com"], subject: "Draft" }),
  ];
  const messages = {
    ask: [msg("1", "ask", "carly@evolutionpgs.com", [ME], new Date(NOW - 4 * DAY_MS).toISOString(), "Thanks for the call. Can you send the updated rev-share model (v4)?", { fromName: "Carly Ruiz" })],
    mine: [msg("2", "mine", ME, ["ashley@evolutionpgs.com"], new Date(NOW - 6 * DAY_MS).toISOString(), "Could you sign the fee schedule?")],
    promise: [msg("3", "promise", "lorenzo@evolutionpgs.com", [ME], new Date(NOW - 2 * DAY_MS).toISOString(), "Got it. I'll send the walkthrough photos by Friday.", { fromName: "Lorenzo Vitale" })],
    bot: [msg("4", "bot", "noreply@evolutionpgs.com", [ME], new Date(NOW).toISOString(), "Can you pay this?")],
    draft: [
      msg("5", "draft", "carly@evolutionpgs.com", [ME], new Date(NOW - DAY_MS).toISOString(), "All good, thanks."),
      msg("6", "draft", ME, ["carly@evolutionpgs.com"], new Date(NOW).toISOString(), "Can you?", { isDraft: true }),
    ],
  };
  const loops = openLoops({ threads, messages, people: {}, self, now: NOW });
  assert.deepEqual(loops.youOwe.map((l) => [l.conversationID, l.title, l.days]), [["ask", "Send the updated rev-share model (v4)", 4]]);
  assert.match(loops.youOwe[0].detail, /^Carly Ruiz asked /);
  assert.deepEqual(loops.theyOwe.map((l) => l.conversationID), ["promise", "mine"]);
  assert.match(loops.theyOwe[0].detail, /said “by Friday”/);
});

test("open loops: calendar invites are not something you owe", () => {
  const teams = [
    "________________________________________________________________________________",
    "Microsoft Teams meeting",
    "Join: https://teams.microsoft.com/meet/257316280358015?p=Q6BfDfZmRPhtEr9ZIT",
    "Meeting ID: 257 316 280 358 015",
    "Passcode: Hy255g9J",
    "Need help? | System reference",
    "For organizers: Meeting options",
    "________________________________________________________________________________",
  ].join("\n");
  const threads = [
    conv("teams", { participantEmails: ["brooks@example.com"], subject: "Spot Parking - EPGS" }),
    conv("gcal", { participantEmails: ["carly@evolutionpgs.com"], subject: "Invitation: EPGS weekly sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST) (me@gmail.com)" }),
    conv("real", { participantEmails: ["carly@evolutionpgs.com"], subject: "Re: Invitation: EPGS weekly sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST) (me@gmail.com)" }),
  ];
  const messages = {
    teams: [msg("1", "teams", "brooks@example.com", [ME], new Date(NOW - 126 * DAY_MS).toISOString(), teams, { fromName: "Brooks Ellis", attachments: [{ id: "ics", filename: "invite.ics", byteCount: 4096, kind: "file", mimeType: "text/calendar" }] })],
    gcal: [msg("2", "gcal", "carly@evolutionpgs.com", [ME], new Date(NOW - 3 * DAY_MS).toISOString(), "When: Thu Dec 10, 2026 2pm – 2:45pm", { fromName: "Carly Ruiz" })],
    real: [msg("3", "real", "carly@evolutionpgs.com", [ME], new Date(NOW - DAY_MS).toISOString(), "Can you send the deck before the sync?", { fromName: "Carly Ruiz" })],
  };
  const loops = openLoops({ threads, messages, people: {}, self, now: NOW });
  assert.deepEqual(loops.youOwe.map((l) => l.conversationID), ["real"]);
  assert.equal(isCalendarInvite({ subject: "Spot Parking - EPGS", message: messages.teams[0], text: teams }), true);
  assert.equal(isCalendarInvite({ subject: "Lunch", message: null, text: "Can you send the model?" }), false);
  // The invite's own description can ask something. It is still not a loop. A reply that asks is.
  const described = [
    conv("desc", { participantEmails: ["carly@evolutionpgs.com"], subject: "Invitation: Weekly Checkin @ Wed Dec 16, 2026 11am - 11:45am (MST) (me@gmail.com)" }),
    conv("rsvp", { participantEmails: ["dean@spotparking.com"], subject: "Accepted: Weekly Checkin" }),
    conv("reply", { participantEmails: ["carly@evolutionpgs.com"], subject: "Re: Invitation: Weekly Checkin @ Wed Dec 16, 2026 11am - 11:45am (MST) (me@gmail.com)" }),
  ];
  const describedMessages = {
    desc: [msg("d", "desc", "carly@evolutionpgs.com", [ME], new Date(NOW - DAY_MS).toISOString(), "Can you bring the fee schedule?", { fromName: "Carly Ruiz" })],
    rsvp: [msg("s", "rsvp", "dean@spotparking.com", [ME], new Date(NOW - DAY_MS).toISOString(), "Dean Smith has accepted this invitation.", { fromName: "Dean Smith" })],
    reply: [msg("r", "reply", "carly@evolutionpgs.com", [ME], new Date(NOW - DAY_MS).toISOString(), "Can you send the deck before the sync?", { fromName: "Carly Ruiz" })],
  };
  const describedLoops = openLoops({ threads: described, messages: describedMessages, people: {}, self, now: NOW });
  assert.deepEqual(describedLoops.youOwe.map((l) => l.conversationID), ["reply"]);
});

test("closed loops stay hidden until a newer message arrives", () => {
  const threads = [conv("ask", { participantEmails: ["carly@evolutionpgs.com"], subject: "Rev-share model" })];
  const since = new Date(NOW - 4 * DAY_MS).toISOString();
  const messages = { ask: [msg("1", "ask", "carly@evolutionpgs.com", [ME], since, "Can you send the model?", { fromName: "Carly Ruiz" })] };
  const loops = openLoops({ threads, messages, people: {}, self, now: NOW });
  assert.equal(withoutClosed(loops, [{ id: "ask", at: since }]).youOwe.length, 0);
  const later = new Date(NOW - DAY_MS).toISOString();
  const again = openLoops({
    threads,
    messages: { ask: [...messages.ask, msg("2", "ask", "carly@evolutionpgs.com", [ME], later, "Any update?", { fromName: "Carly Ruiz" })] },
    people: {},
    self,
    now: NOW,
  });
  assert.equal(withoutClosed(again, [{ id: "ask", at: since }]).youOwe.length, 1);
});

test("open loops: a teammate's reply counts as ours", () => {
  const team = new Set(["cooper@spotparking.com"]);
  const threads = [
    conv("answered", { participantEmails: ["carly@evolutionpgs.com", "cooper@spotparking.com"], subject: "Rev-share" }),
    conv("asked", { participantEmails: ["carly@evolutionpgs.com", "cooper@spotparking.com"], subject: "Fee schedule" }),
  ];
  const messages = {
    answered: [
      msg("1", "answered", "carly@evolutionpgs.com", [ME, "cooper@spotparking.com"], new Date(NOW - 5 * DAY_MS).toISOString(), "Can you send the model?", { fromName: "Carly Ruiz" }),
      msg("2", "answered", "cooper@spotparking.com", ["carly@evolutionpgs.com"], new Date(NOW - DAY_MS).toISOString(), "Sent it over.", { fromName: "Cooper Young" }),
    ],
    asked: [msg("3", "asked", "cooper@spotparking.com", ["carly@evolutionpgs.com"], new Date(NOW - 2 * DAY_MS).toISOString(), "Could you sign the fee schedule?", { fromName: "Cooper Young" })],
  };
  const loops = openLoops({ threads, messages, people: {}, self, team, now: NOW });
  assert.equal(loops.youOwe.length, 0);
  assert.deepEqual(loops.theyOwe.map((l) => l.conversationID), ["asked"]);
  assert.match(loops.theyOwe[0].detail, /^Cooper Young asked /);
});

test("askToTask turns a question into a task line", () => {
  assert.equal(askToTask("Hi Ryan, could you please confirm the install date?"), "Confirm the install date");
  assert.equal(askToTask("Let me know if Thursday works."), "Confirm Thursday works");
});

test("timeline: emails, invite meetings, recaps, and Calendar beats the invite copy", () => {
  const threads = [
    conv("mail", { participantEmails: ["carly@evolutionpgs.com"], subject: "Re: Fees", lastMessageAt: "2026-12-09T16:12:00Z", attachmentCount: 1 }),
    conv("inv", { participantEmails: ["carly@evolutionpgs.com"], subject: "Invitation: EPGS weekly sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST) (me@gmail.com)" }),
    conv("recap", { participantEmails: ["executive-assistant@e.read.ai"], subject: "Recap: Fees & Revenue Share call", lastFrom: "executive-assistant@e.read.ai", lastMessageAt: "2026-12-04T19:00:00Z" }),
  ];
  const messages = {
    mail: [
      msg("m0", "mail", ME, ["carly@evolutionpgs.com"], "2026-12-08T23:10:00Z", "Draft attached"),
      msg("m1", "mail", "carly@evolutionpgs.com", [ME, "ashley@evolutionpgs.com"], "2026-12-09T16:12:00Z", "Looping in Ashley", { fromName: "Carly Ruiz" }),
    ],
  };
  const items = buildTimeline({ threads, messages, people: {}, meetings: [], self, now: NOW });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId["mail:mail"].meta, "Carly Ruiz to you, Ashley");
  assert.equal(byId["mail:mail"].tag, "1 file");
  assert.equal(byId["invite:inv"].kind, "upcoming");
  assert.equal(byId["invite:inv"].title, "EPGS weekly sync");
  assert.equal(byId["note:recap"].source, "read.ai");
  const start = byId["invite:inv"].at;
  const withCal = buildTimeline({ threads, messages, people: {}, meetings: [{ id: "c1", title: "EPGS weekly sync", start, end: start, attendees: ["carly@evolutionpgs.com"] }], self, now: NOW });
  assert.equal(withCal.filter((i) => i.title === "EPGS weekly sync").length, 1);
  assert.equal(withCal.find((i) => i.title === "EPGS weekly sync")!.source, "calendar");
  const groups = groupTimeline(items, NOW, false);
  assert.equal(groups[0].key, "upcoming");
  assert.equal(groups[0].hint, "From the invite email");
});

test("timeline: a Teams card is not the event description", () => {
  const teams = [
    "Microsoft Teams meeting",
    "Join: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC",
    "Meeting ID: 272 254 479 570 904",
    "Passcode: xQ9k7pJ3",
    "________________________________",
    "Need help? | System reference",
    "For organizers: Meeting options",
  ].join("\n");
  const start = "2026-12-16T18:00:00.000Z";
  const card = buildTimeline({
    threads: [],
    messages: {},
    people: {},
    meetings: [{ id: "c1", title: "Weekly Checkin", start, end: "2026-12-16T18:45:00.000Z", attendees: ["dean@spotparking.com"], location: "Microsoft Teams Meeting", description: teams }],
    self,
    now: NOW,
  });
  assert.equal(card[0].snippet, "");
  assert.equal(card[0].meeting?.description, undefined);
  assert.equal(card[0].meeting?.location, undefined);
  assert.equal(card[0].meeting?.joinUrl, "https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC");
  const noted = buildTimeline({
    threads: [],
    messages: {},
    people: {},
    meetings: [{ id: "c2", title: "Weekly Checkin", start, end: start, attendees: [], location: "Hotel Alba, lobby", description: `Bring the fee schedule.\n\n${teams}` }],
    self,
    now: NOW,
  });
  assert.equal(noted[0].meeting?.description, "Bring the fee schedule.");
  assert.equal(noted[0].meeting?.location, "Hotel Alba, lobby");
  assert.equal(meetingPlace("Google Meet"), undefined);
});

test("invite subject parsing and recap detection", () => {
  const p = parseInviteSubject("Updated invitation: Board prep @ Mon Dec 14, 2026 9:30am - 10am (MST) (me@gmail.com)");
  assert.ok(p);
  assert.equal(p!.title, "Board prep");
  assert.equal(new Date(p!.start).getMinutes(), 30);
  assert.equal(parseInviteSubject("Re: lunch?"), null);
  assert.equal(recapSource("executive-assistant@e.read.ai", "x"), "read.ai");
  assert.equal(recapSource("gemini-notes@google.com", "Notes: sync"), "gemini");
  assert.equal(recapSource("carly@evolutionpgs.com", "Notes from me"), null);
});

test("files: traded attachments only, repeats fold into the newest, sender names", () => {
  const threads = [conv("t", { participantEmails: ["carly@evolutionpgs.com"] })];
  const att = (id: string, filename: string, byteCount: number, kind: "file" | "image" = "file") => ({ id, filename, byteCount, kind });
  const messages = {
    t: [
      msg("1", "t", "carly@evolutionpgs.com", [ME], "2026-12-01T00:00:00Z", "", { fromName: "Carly Ruiz", attachments: [att("a", "Fees-v4.pdf", 318_000), att("b", "logo.png", 4_000, "image"), att("c", "invite.ics", 2_000)] }),
      msg("2", "t", ME, ["carly@evolutionpgs.com"], "2026-12-05T00:00:00Z", "", { attachments: [att("d", "Fees-v4.pdf", 318_000), att("e", "Rates.xlsx", 63_000)] }),
    ],
  };
  const files = collectFiles({ threads, messages, people: {}, self });
  assert.deepEqual(files.map((f) => [f.name, f.sender]), [["Fees-v4.pdf", "you"], ["Rates.xlsx", "you"]]);
  assert.deepEqual(filterCounts(files), { all: 2, pdf: 1, deck: 0, sheet: 1, image: 0 });
  assert.equal(fileKind("deck.key"), "deck");
});

test("topics: phrases across subjects, '&' joins, stop words and the Space name skipped", () => {
  const subs = ["Re: Fees & Revenue Share", "Recap: Fees & Revenue Share call", "Notes: Fees & Revenue Share", "DoubleTree Nashville install date", "DoubleTree Nashville: install walkthrough", "EPGS weekly sync", "EPGS update"];
  const topics = extractTopics(subs.map((s, i) => conv(String(i), { subject: s })), 6, ["EPGS"]);
  assert.equal(topics[0].label, "Fees & Revenue Share");
  assert.equal(topics[0].threads, 3);
  assert.ok(topics.some((t) => t.label.startsWith("DoubleTree Nashville")));
  assert.ok(!topics.some((t) => /^epgs$/i.test(t.label)));
  assert.ok(!topics.some((t) => t.label === "Revenue Share"));
});

test("Collaborative Spaces: an excluded thread is out whatever the rules say; a hand-added one is in (never from Trash)", () => {
  const r = rules({ domains: ["evolutionpgs.com"] });
  const res = matchSpace({ rules: r, excludedThreads: ["fees"], manualThreads: ["personal", "binned"] }, {
    conversations: [
      conv("fees", { participantEmails: ["carly@evolutionpgs.com"] }),
      conv("ops", { participantEmails: ["lorenzo@evolutionpgs.com"] }),
      conv("personal", { participantEmails: ["pat@gmail.com"] }),
      conv("binned", { participantEmails: ["pat@gmail.com"], mailbox: "trash" }),
    ],
    messages: {},
    people: {},
    gmailLabels: [],
    self: [ME],
  });
  assert.deepEqual(new Set(res.threads.map((t) => t.id)), new Set(["ops", "personal"]));
});
