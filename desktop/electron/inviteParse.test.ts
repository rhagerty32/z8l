import test from "node:test";
import assert from "node:assert/strict";
import { allowedJoinUrl, MAX_ICS_BYTES, parseContentLine, parseDuration, parseIcs, unescapeText, unfoldLines } from "./inviteParse.js";
import { resolveTzid, wallTimeToUtc, zoneOffsetMs, parseUtcOffset, WINDOWS_TO_IANA } from "./inviteTimezones.js";
import {
  ALL_DAY_ICS,
  APPLE_ICS,
  GOOGLE_MEET_ICS,
  OUTLOOK_TEAMS_ICS,
  RECURRING_WITH_EXCEPTION_ICS,
  REPLY_ICS,
  WEBEX_CANCEL_ICS,
  ZOOM_ICS,
} from "./inviteFixtures.js";

const ME = ["ryan@spotparking.com"];

test("ics: Google Meet invite — zone, title, join, organizer, guests without rooms, self needs action", () => {
  const invite = parseIcs(GOOGLE_MEET_ICS, { selfEmails: ME })!;
  assert.ok(invite);
  assert.equal(invite.uid, "kpdxqrvhne@google.com");
  assert.equal(invite.method, "request");
  assert.equal(invite.title, "Fees & Revenue Share · follow-up");
  // 2:00 PM MST = 21:00 UTC.
  assert.equal(new Date(invite.startMs).toISOString(), "2026-12-10T21:00:00.000Z");
  assert.equal(invite.endMs - invite.startMs, 45 * 60_000);
  assert.equal(invite.tzid, "America/Denver");
  assert.equal(invite.rrule, "FREQ=WEEKLY;BYDAY=TH");
  assert.equal(invite.provider, "meet");
  assert.equal(invite.joinUrl, "https://meet.google.com/kpd-xqrv-hne");
  assert.equal(invite.organizer, "carly@evolutionpgs.com");
  assert.equal(invite.organizerName, "Carly Ruiz");
  assert.equal(invite.selfPartstat, "needsAction");
  assert.deepEqual(invite.guests, { total: 3, yes: 1, no: 0, maybe: 1, pending: 1 });
  assert.equal(invite.sequence, 0);
  assert.equal(invite.status, "confirmed");
  assert.equal(new Date(invite.dtstampMs!).toISOString(), "2026-12-09T16:12:00.000Z");
});

test("ics: Outlook/Teams — Windows zone name maps to IANA, folded lines, Teams link from X- property, case-insensitive self", () => {
  const invite = parseIcs(OUTLOOK_TEAMS_ICS, { selfEmails: ME })!;
  assert.equal(invite.tzid, "America/New_York");
  // 1:00 PM EST = 18:00 UTC.
  assert.equal(new Date(invite.startMs).toISOString(), "2026-12-04T18:00:00.000Z");
  assert.equal(invite.provider, "teams");
  assert.match(invite.joinUrl!, /^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//);
  assert.equal(invite.title, "Fees & Revenue Share - Spot Portal");
  assert.equal(invite.selfPartstat, "needsAction");
  assert.equal(invite.organizerName, "Lorenzo Melone");
});

test("ics: Zoom — DURATION instead of DTEND, link from LOCATION, accepted", () => {
  const invite = parseIcs(ZOOM_ICS, { selfEmails: ME })!;
  assert.equal(invite.provider, "zoom");
  assert.equal(invite.joinUrl, "https://parkengage.zoom.us/j/84213307715?pwd=abc");
  assert.equal(invite.endMs - invite.startMs, 30 * 60_000);
  assert.equal(invite.selfPartstat, "accepted");
});

test("ics: Apple — in person with an escaped address, quoted CN, tentative, sequence 1", () => {
  const invite = parseIcs(APPLE_ICS, { selfEmails: ME })!;
  assert.equal(invite.provider, "inPerson");
  assert.equal(invite.location, "100 Middle St, New Bern, NC 28560");
  assert.equal(invite.joinUrl, undefined);
  assert.equal(invite.organizerName, "Vitale, Lorenzo");
  assert.equal(invite.selfPartstat, "tentative");
  assert.equal(invite.sequence, 1);
  // 7:00 AM CST = 13:00 UTC.
  assert.equal(new Date(invite.startMs).toISOString(), "2026-12-16T13:00:00.000Z");
});

test("ics: Webex cancel — METHOD:CANCEL, STATUS:CANCELLED, link from URL", () => {
  const invite = parseIcs(WEBEX_CANCEL_ICS, { selfEmails: ME })!;
  assert.equal(invite.method, "cancel");
  assert.equal(invite.status, "cancelled");
  assert.equal(invite.sequence, 2);
  assert.equal(invite.provider, "webex");
  assert.equal(invite.joinUrl, "https://hartwellins.webex.com/meet/jkessler");
});

test("ics: REPLY names who answered and how", () => {
  const invite = parseIcs(REPLY_ICS, { selfEmails: ME })!;
  assert.equal(invite.method, "reply");
  assert.equal(invite.replyFrom, "Dean Smith");
  assert.equal(invite.replyPartstat, "accepted");
});

test("ics: all-day events are UTC midnights with an exclusive end", () => {
  const invite = parseIcs(ALL_DAY_ICS)!;
  assert.equal(invite.allDay, true);
  assert.equal(new Date(invite.startMs).toISOString(), "2026-12-24T00:00:00.000Z");
  assert.equal(new Date(invite.endMs).toISOString(), "2026-12-26T00:00:00.000Z");
  assert.equal(invite.method, "publish");
});

test("ics: a series with a moved occurrence picks the master event", () => {
  const invite = parseIcs(RECURRING_WITH_EXCEPTION_ICS)!;
  assert.equal(invite.title, "Weekly sync");
  assert.equal(invite.rrule, "FREQ=WEEKLY;BYDAY=TH");
  assert.equal(invite.recurrenceId, undefined);
});

test("ics: a lone moved occurrence keeps its RECURRENCE-ID", () => {
  const only = RECURRING_WITH_EXCEPTION_ICS.replace(/BEGIN:VEVENT\r\nUID:series-1\r\nDTSTART:20261210[\s\S]*?END:VEVENT\r\n/, "");
  const invite = parseIcs(only)!;
  assert.equal(invite.recurrenceId, "20261217T210000Z");
  assert.equal(invite.sequence, 3);
});

test("ics: junk, oversized, or UID-less input is not an invite", () => {
  assert.equal(parseIcs(""), null);
  assert.equal(parseIcs("hello"), null);
  assert.equal(parseIcs("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20261210T210000Z\r\nEND:VEVENT\r\nEND:VCALENDAR"), null);
  assert.equal(parseIcs("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nEND:VEVENT\r\nEND:VCALENDAR"), null);
  assert.equal(parseIcs(GOOGLE_MEET_ICS + "X".repeat(MAX_ICS_BYTES)), null);
});

test("ics: LF-only files and lower-case property names still parse", () => {
  const lf = ZOOM_ICS.replace(/\r\n/g, "\n").replace("SUMMARY:", "summary:");
  const invite = parseIcs(lf)!;
  assert.equal(invite.title, "ParkEngage integration review");
});

test("ics: line unfolding, quoted params and text escapes", () => {
  assert.deepEqual(unfoldLines("A:one\r\n two\r\n\tthree\r\nB:x"), ["A:onetwothree", "B:x"]);
  const prop = parseContentLine('ORGANIZER;CN="Vitale, Lorenzo";SENT-BY="mailto:a@b.c":mailto:l@h.com')!;
  assert.equal(prop.params.CN, "Vitale, Lorenzo");
  assert.equal(prop.value, "mailto:l@h.com");
  assert.equal(unescapeText("a\\, b\\; c\\nd\\\\e"), "a, b; c\nd\\e");
  assert.equal(parseDuration("PT1H30M"), 90 * 60_000);
  assert.equal(parseDuration("P1D"), 86_400_000);
  assert.equal(parseDuration("-PT15M"), -15 * 60_000);
  assert.equal(parseDuration("bogus"), null);
});

test("join links: https only, known hosts only, no credentials or ports", () => {
  assert.equal(allowedJoinUrl("https://meet.google.com/abc-defg-hij")?.provider, "meet");
  assert.equal(allowedJoinUrl("https://us02web.zoom.us/j/123?pwd=x")?.provider, "zoom");
  assert.equal(allowedJoinUrl("https://zoom.us/j/123")?.provider, "zoom");
  assert.equal(allowedJoinUrl("https://teams.microsoft.com/l/meetup-join/x")?.provider, "teams");
  assert.equal(allowedJoinUrl("https://teams.live.com/meet/9")?.provider, "teams");
  assert.equal(allowedJoinUrl("https://acme.webex.com/meet/x")?.provider, "webex");
  assert.equal(allowedJoinUrl("http://meet.google.com/abc"), null);
  assert.equal(allowedJoinUrl("https://meet.google.com.evil.io/abc"), null);
  assert.equal(allowedJoinUrl("https://evil.io/?u=https://meet.google.com/x"), null);
  assert.equal(allowedJoinUrl("https://user:pw@meet.google.com/abc"), null);
  assert.equal(allowedJoinUrl("https://meet.google.com:8443/abc"), null);
  assert.equal(allowedJoinUrl("https://notzoom.us/j/1"), null);
  assert.equal(allowedJoinUrl("javascript:alert(1)"), null);
});

test("ics: a non-allowlisted link in DESCRIPTION never becomes the Join button", () => {
  const evil = ZOOM_ICS.replace(/LOCATION:.*\r\n/, "LOCATION:Room 4\r\n").replace(/DESCRIPTION:.*\r\n/, "DESCRIPTION:Join https://zoom.us.evil.example/j/1\r\n");
  const invite = parseIcs(evil)!;
  assert.equal(invite.joinUrl, undefined);
});

test("time zones: Windows names, Outlook labels, Mozilla prefixes and offsets", () => {
  assert.equal(resolveTzid("Pacific Standard Time"), "America/Los_Angeles");
  assert.equal(resolveTzid("Mountain Standard Time"), "America/Denver");
  assert.equal(resolveTzid("US Mountain Standard Time"), "America/Phoenix");
  assert.equal(resolveTzid("W. Europe Standard Time"), "Europe/Berlin");
  assert.equal(resolveTzid('"America/Denver"'), "America/Denver");
  assert.equal(resolveTzid("/mozilla.org/20050126_1/America/New_York"), "America/New_York");
  assert.equal(resolveTzid("(UTC-07:00) Mountain Time (US & Canada)"), "America/Denver");
  assert.equal(resolveTzid("Not A Zone"), null);
  assert.ok(Object.keys(WINDOWS_TO_IANA).length > 50);
  assert.equal(zoneOffsetMs(Date.UTC(2026, 11, 10, 12), "America/Denver"), -7 * 3_600_000);
  assert.equal(zoneOffsetMs(Date.UTC(2026, 6, 10, 12), "America/Denver"), -6 * 3_600_000);
  assert.equal(new Date(wallTimeToUtc({ year: 2026, month: 3, day: 8, hour: 3, minute: 30, second: 0 }, "America/Denver")).toISOString(), "2026-03-08T09:30:00.000Z");
  assert.equal(parseUtcOffset("-0700"), -7 * 3_600_000);
  assert.equal(parseUtcOffset("+0530"), 5.5 * 3_600_000);
});
