import assert from "node:assert/strict";
import test from "node:test";
import { noteBesideInvite } from "./inviteBody.ts";

const GOOGLE_REPLY =
  "Walk through queue priorities Dean Smith has accepted this invitation. Join with Google Meet Meeting link meet.google.com/swe-xowv-rgu When Wednesday Dec 9, 2026 Guests Ryan Hagerty - organizer Invitation from Google Calendar You are receiving this email because you are subscribed to calendar notifications.";

const TEAMS =
  "________________________________________________________________________________ Microsoft Teams meeting Join: https://teams.microsoft.com/meet/2522924812388142 Meeting ID: 252 292 481 238 814 2 Passcode: me3Kh242";

test("a Google RSVP email is the template, so the card replaces it", () => {
  assert.equal(noteBesideInvite(GOOGLE_REPLY, "Walk through queue priorities"), null);
});

test("a Teams invite email is the template", () => {
  assert.equal(noteBesideInvite(TEAMS, "Quick Chat | Spot Parking"), null);
});

test("a note written above the template stays", () => {
  const body = "Can we keep this to 30 minutes?\n\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/1";
  assert.equal(noteBesideInvite(body, "Quick Chat"), "Can we keep this to 30 minutes?");
});

test("a normal message is left alone", () => {
  assert.equal(noteBesideInvite("The deck is attached.", "Walk through queue priorities"), "The deck is attached.");
});

// ---------- Dec 10 hardening: every vendor, HTML, forwards, and never eating real prose ----------

import { inviteBodyPlan, isDateLine, looksLikeInviteTemplate, plainInviteText } from "./inviteBody.ts";

const GOOGLE_INVITE = [
  "Walk through queue priorities",
  "Wednesday Dec 9, 2026 ⋅ 3pm – 3:30pm",
  "Mountain Time - Denver",
  "",
  "Join with Google Meet",
  "meet.google.com/swe-xowv-rgu",
  "Join by phone",
  "(US) +1 470-273-8395 PIN: 123",
  "",
  "View all guest info",
  "Reply for ryan@spotparking.com and view more details",
  "Invitation from Google Calendar",
].join("\n");

test("Google invite: title, date and zone header plus template all go; the card covers it", () => {
  assert.equal(noteBesideInvite(GOOGLE_INVITE, "Walk through queue priorities"), null);
});

test("Google update and cancellation templates are recognized", () => {
  assert.equal(noteBesideInvite("This event has been updated\nChanged: time\nSync\nThursday Dec 10, 2026 ⋅ 2pm – 2:45pm", "Sync"), null);
  assert.equal(noteBesideInvite("This event has been canceled.\nSync\nThursday Dec 10, 2026", "Sync"), null);
  assert.equal(noteBesideInvite("Updated invitation: Sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST)\nThis event has been changed.", "Sync"), null);
});

test("Google RSVP with a note keeps the note", () => {
  const body = "Sync\nDean Smith has accepted this invitation and says:\n\"Running 5 late, start without me\"\n\nJoin with Google Meet";
  assert.equal(noteBesideInvite(body, "Sync"), "Running 5 late, start without me");
});

test("Google invite with a personal note above the template keeps every line of the note", () => {
  const body = `Hey Ryan,\nPulling in Carly for the fee schedule.\n\nThanks!\n\n${GOOGLE_INVITE}`;
  assert.equal(noteBesideInvite(body, "Walk through queue priorities"), "Hey Ryan,\nPulling in Carly for the fee schedule.\n\nThanks!");
});

test("Teams / Outlook HTML invite: tags and entities out, template gone, note kept", () => {
  const html =
    "<html><head><style>p{margin:0}</style></head><body><p>Agenda attached &mdash; please review&nbsp;first.</p>" +
    "<div>________________________________________________________________________________</div>" +
    "<div><b>Microsoft Teams</b> Need help?</div><div><a href='https://teams.microsoft.com/l/meetup-join/1'>Join the meeting now</a></div>" +
    "<div>Meeting ID: 252 292 481 238</div><div>Passcode: me3Kh242</div></body></html>";
  assert.equal(noteBesideInvite(html, "Quick Chat | Spot Parking"), "Agenda attached &mdash; please review first.".replace("&mdash;", "—"));
});

test("Outlook forwarded invite: the forward header between the note and the template goes", () => {
  const body = [
    "FYI, see below.",
    "",
    "-----Original Appointment-----",
    "From: Lorenzo <lorenzo@evolutionpgs.com>",
    "Sent: Tuesday, December 8, 2026 4:12 PM",
    "To: Ryan Hagerty",
    "Subject: Revenue share",
    "When: Friday, December 11, 2026 10:00 AM-10:30 AM (UTC-07:00) Mountain Time (US & Canada).",
    "Where: Microsoft Teams Meeting",
    "",
    "Microsoft Teams meeting",
    "Join: https://teams.microsoft.com/meet/1",
  ].join("\n");
  assert.equal(noteBesideInvite(body, "Revenue share"), "FYI, see below.");
});

test("Zoom, Webex, iCloud, Calendly and Luma templates are recognized", () => {
  assert.equal(noteBesideInvite("Alfredo is inviting you to a scheduled Zoom meeting.\nTopic: Ops\nJoin Zoom Meeting\nhttps://us02web.zoom.us/j/123", "Ops"), null);
  assert.equal(noteBesideInvite("Join Webex meeting\nhttps://acme.webex.com/acme/j.php?MTID=x\nMeeting number (access code): 2553 123 4567", "Ops"), null);
  assert.equal(noteBesideInvite("Brooke has invited you to an event.\nFamily dinner\nSunday, Dec 13, 2026", "Family dinner"), null);
  assert.equal(noteBesideInvite("Hi Ryan,\nA new event has been scheduled.\nEvent Type: 30 Minute Meeting\nInvitee: Sam", "30 Minute Meeting"), null);
  assert.equal(noteBesideInvite("You're registered for Utah Founders Night\nView event page", "Utah Founders Night"), null);
});

test("never eats real prose: a sentence that mentions a day and time is a note, not a date line", () => {
  assert.equal(isDateLine("Wednesday Dec 9, 2026 ⋅ 3pm – 3:30pm"), true);
  assert.equal(isDateLine("Thu, Dec 10 · 2:00 – 2:45 PM MST"), true);
  assert.equal(isDateLine("Can we move this to Friday at 3pm?"), false);
  assert.equal(isDateLine("Let's push to Dec 12"), false);
  assert.equal(noteBesideInvite("Can we move this to Friday at 3pm?\n\nJoin with Google Meet", "Sync"), "Can we move this to Friday at 3pm?");
  assert.equal(noteBesideInvite("Sync notes: Sync went well.\nJoin with Google Meet", "Sync"), "Sync notes: Sync went well.", "the title inside prose is not stripped");
});

test("a normal email is returned exactly as written (no whitespace rewrite)", () => {
  const body = "Line one\n\n\n\nLine two   with  spaces";
  assert.equal(noteBesideInvite(body, "Sync"), body.trim());
  assert.equal(looksLikeInviteTemplate(body), false);
  assert.equal(noteBesideInvite("", "Sync"), null);
});

test("plain text: block tags become breaks, scripts and zero-widths vanish, entities decode once", () => {
  assert.equal(plainInviteText("<p>A&amp;B</p><script>x()</script><div>C&#8217;s\u200b</div>"), "A&B\nC’s");
  assert.equal(plainInviteText("Tom &amp;amp; Jerry"), "Tom &amp; Jerry");
});

test("reader plan: parsed invite shows the card and only the note; partial waits; HTML never drawn", () => {
  const plan = inviteBodyPlan({ inviteTitle: "Walk through queue priorities", holding: false, body: GOOGLE_INVITE });
  assert.deepEqual(plan, { card: "invite", note: null, plainOnly: true, hideCalendarFiles: true });
  const partial = inviteBodyPlan({ inviteTitle: "Sync", holding: false, isPartial: true, body: "Hey, quick note. Join with Google Meet" });
  assert.equal(partial.note, null, "a snippet waits for the full body instead of flashing template text");
});

test("reader plan: while the scan runs, the pending card shows and the raw template never does", () => {
  const unknownVendor = inviteBodyPlan({ holding: true, body: "Proprietary Booking System\nYour appointment details follow" });
  assert.deepEqual(unknownVendor, { card: "pending", note: null, plainOnly: true, hideCalendarFiles: true });
  const withNote = inviteBodyPlan({ holding: true, body: `See you there!\n\n${GOOGLE_INVITE}` });
  assert.equal(withNote.card, "pending");
  assert.equal(withNote.note, "See you there!");
  const normal = inviteBodyPlan({ holding: false, body: "The deck is attached." });
  assert.deepEqual(normal, { card: "none", note: undefined, plainOnly: false, hideCalendarFiles: false });
});
