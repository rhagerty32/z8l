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
