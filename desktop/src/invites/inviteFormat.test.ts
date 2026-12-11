import test from "node:test";
import assert from "node:assert/strict";
import {
  chipLabel,
  chipWhen,
  cleanInviteTitle,
  invitePill,
  inviteRowTitle,
  joinDisplay,
  placeBlocks,
  rowWhen,
  rruleSummary,
  shortWhen,
  calendarDayUrl,
} from "./inviteFormat.ts";
import { hiddenCalendarFiles, isCalendarAttachment, visibleAttachments } from "./inviteAttachments.ts";
import type { ConversationInvite } from "../types";

process.env.TZ = "America/Denver";
const NOW = Date.parse("2026-12-10T16:00:00Z"); // Thu Dec 10, 9 AM MST
const at = (iso: string) => Date.parse(iso);

function face(patch: Partial<ConversationInvite> = {}): ConversationInvite {
  return { uid: "u", title: "Fees & Revenue Share · follow-up", provider: "meet", startMs: at("2026-12-10T21:00:00Z"), endMs: at("2026-12-10T21:45:00Z"), state: "request", ...patch };
}

test("titles: invite prefixes and Google's @-trailer are stripped; a rename wins", () => {
  assert.equal(cleanInviteTitle("Invitation: Board prep @ Mon Dec 14, 2026 9:30am - 10am (MST) (me@x.com)"), "Board prep");
  assert.equal(cleanInviteTitle("Updated invitation with note: Sync @ Weekly from 9am to 10am on Monday (MST) (me@x.com)"), "Sync");
  assert.equal(cleanInviteTitle("Re: Fwd: Canceled event: Lunch"), "Lunch");
  assert.equal(cleanInviteTitle("Accepted: EPGS weekly sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST)"), "EPGS weekly sync");
  assert.equal(cleanInviteTitle("Invitation to collaborate"), "Invitation to collaborate");
  assert.equal(inviteRowTitle({ subject: "Invitation: X @ Thu Dec 10, 2026 2pm (MST)", localTitle: null, invite: face({ title: "From the ics" }) }), "From the ics");
  assert.equal(inviteRowTitle({ subject: "Invitation: X @ Thu Dec 10, 2026 2pm (MST)", localTitle: null, invite: face({ title: "(No title)" }) }), "X");
  assert.equal(inviteRowTitle({ subject: "s", localTitle: "Mine", invite: face() }), "Mine");
});

test("row time: Figma wording, ranges for wide rows, moved times struck through", () => {
  assert.equal(chipWhen(face(), NOW), "Thu, Dec 10 · 2:00 PM");
  assert.deepEqual(rowWhen(face(), false), { lead: "Thu, Dec 10 · ", time: "2:00 PM" });
  assert.deepEqual(rowWhen(face(), true), { lead: "Thu, Dec 10 · ", time: "2:00–2:45 PM" });
  const moved = face({ state: "updated", startMs: at("2026-12-14T18:00:00Z"), endMs: at("2026-12-14T18:30:00Z"), prevStartMs: at("2026-12-14T16:00:00Z") });
  assert.deepEqual(rowWhen(moved, false), { lead: "Dec 14 · ", old: "9:00", time: "11:00 AM" });
  assert.deepEqual(rowWhen(moved, true), { lead: "Mon, Dec 14 · ", old: "9:00–9:30 AM", time: "11:00–11:30 AM" });
  const acrossNoon = { ...moved, prevStartMs: at("2026-12-14T20:00:00Z") };
  assert.equal(rowWhen(acrossNoon, false).old, "1:00 PM");
  const otherDay = { ...moved, prevStartMs: at("2026-12-11T18:00:00Z") };
  assert.equal(rowWhen(otherDay, false).old, "Dec 11 11:00 AM");
  const allDay = face({ allDay: true, startMs: Date.UTC(2026, 11, 18), endMs: Date.UTC(2026, 11, 19) });
  assert.deepEqual(rowWhen(allDay, false), { lead: "Fri, Dec 18 · ", time: "All day" });
  assert.equal(shortWhen(face(), NOW), "Thu 2 PM");
  assert.equal(shortWhen(face({ startMs: at("2026-12-28T17:30:00Z") }), NOW), "Dec 28 10:30 AM");
  assert.equal(shortWhen(allDay, NOW), "Dec 18", "8 days out: the date, not the weekday");
});

test("pill: neutral without Calendar; RSVP? only when z8l can know the answer", () => {
  assert.deepEqual(invitePill(face(), "none", NOW), { kind: "none", label: "" });
  assert.deepEqual(invitePill(face(), "read", NOW), { kind: "rsvp", label: "RSVP?" });
  assert.deepEqual(invitePill(face(), "events", NOW, true), { kind: "conflict", label: "Conflict" });
  assert.equal(invitePill(face(), "none", NOW, true).kind, "none", "no conflicts without Calendar");
  assert.equal(invitePill(face({ rsvp: "accepted" }), "events", NOW, true).kind, "going", "an answer beats a conflict, like the card");
  assert.equal(invitePill(face({ rsvp: "declined" }), "events", NOW).label, "Not going");
  assert.equal(invitePill(face({ state: "updated" }), "none", NOW).kind, "updated");
  assert.equal(invitePill(face({ state: "canceled", rsvp: "accepted" }), "events", NOW).kind, "canceled");
  assert.equal(invitePill(face({ state: "reply", replyFrom: "Carly Ruiz", replyPartstat: "accepted" }), "none", NOW).label, "Carly accepted");
  assert.equal(invitePill(face({ state: "reply", replyFrom: "Carly Ruiz", replyPartstat: "accepted" }), "none", NOW).kind, "replied");
  assert.deepEqual(invitePill(face({ state: "reply", replyFrom: "Robert", replyPartstat: "declined" }), "none", NOW), { kind: "declined", label: "Robert declined" });
  assert.equal(invitePill(face({ state: "reply", replyFrom: "Robert", replyPartstat: "tentative" }), "none", NOW).kind, "maybe");
  assert.equal(invitePill(face({ endMs: NOW - 1 }), "events", NOW, true).kind, "none", "past invites have no pill");
  assert.equal(chipLabel(face(), invitePill(face(), "events", NOW), chipWhen(face())), "Google Meet invite, Thu, Dec 10 · 2:00 PM, reply needed");
});

test("card helpers: rrule summary, join host, calendar day link", () => {
  assert.equal(rruleSummary("FREQ=WEEKLY;BYDAY=TH"), "Weekly on Thursdays");
  assert.equal(rruleSummary("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), "Weekly on weekdays");
  assert.equal(rruleSummary("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"), "Every 2 weeks on Mon, Wed");
  assert.equal(rruleSummary("FREQ=DAILY"), "Daily");
  assert.equal(rruleSummary(undefined), null);
  assert.equal(joinDisplay("https://meet.google.com/kpd-xqrv-hne?authuser=0"), "meet.google.com/kpd-xqrv-hne");
  assert.equal(calendarDayUrl(at("2026-12-10T21:00:00Z"), "America/Denver"), "https://calendar.google.com/calendar/r/day/2026/12/10");
});

test("day grid: overlapping blocks sit side by side, separate ones take the full width", () => {
  const h = 3_600_000;
  const base = at("2026-12-10T19:00:00Z");
  const placed = placeBlocks([
    { id: "lunch", title: "Lunch", startMs: base, endMs: base + 0.75 * h },
    { id: "self", title: "This invite", startMs: base + 2 * h, endMs: base + 2.75 * h, self: true },
    { id: "sync", title: "EPGS weekly sync", startMs: base + 2.5 * h, endMs: base + 3.25 * h, conflict: true },
  ]);
  const byId = Object.fromEntries(placed.map((p) => [p.id, p]));
  assert.equal(byId.lunch.columns, 1);
  assert.equal(byId.self.columns, 2);
  assert.equal(byId.sync.columns, 2);
  assert.notEqual(byId.self.column, byId.sync.column);
});

test("attachments: the card replaces calendar files only when the message has an invite", () => {
  const files = [
    { id: "a", filename: "invite.ics", byteCount: 1, kind: "file" as const, mimeType: "text/calendar" },
    { id: "b", filename: "deck.pdf", byteCount: 1, kind: "file" as const, mimeType: "application/pdf" },
  ];
  assert.equal(isCalendarAttachment(files[0]), true);
  assert.equal(isCalendarAttachment(files[1]), false);
  const withInvite = { attachments: files, invite: { uid: "u" } } as never;
  const without = { attachments: files } as never;
  assert.deepEqual(visibleAttachments(withInvite).map((f: { id: string }) => f.id), ["b"]);
  assert.deepEqual(visibleAttachments(without).map((f: { id: string }) => f.id), ["a", "b"]);
  assert.deepEqual(hiddenCalendarFiles(withInvite).map((f: { id: string }) => f.id), ["a"]);
});
