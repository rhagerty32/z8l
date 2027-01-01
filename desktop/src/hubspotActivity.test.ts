import assert from "node:assert/strict";
import test from "node:test";
import { activityDayLabel, classifyActivity, groupActivities } from "./hubspotActivity.ts";
import type { HubSpotDetailActivity } from "./desktopApi.ts";

const TEAMS_BODY = [
  "________________________________________________________________________________",
  "Microsoft Teams meeting",
  "Join: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC",
  "Meeting ID: 272 254 479 570 904",
  "Passcode: xQ9k7pJ3",
  "________________________________________",
  "Need help? | System reference",
  "For organizers: Meeting options",
  "________________________________________________________________________________",
].join("\n");

function meeting(id: string, timestamp: number, body = TEAMS_BODY): HubSpotDetailActivity {
  return {
    id,
    type: "meeting",
    timestamp,
    title: "Spot Parking x RevPass | Weekly Checkin",
    body,
    endTimestamp: timestamp + 1_800_000,
    outcome: "COMPLETED",
  };
}

test("teams meeting: provider, join, id/passcode, boilerplate stripped", () => {
  const c = classifyActivity(meeting("m1", 1000));
  assert.equal(c.provider, "teams");
  assert.equal(c.providerName, "Microsoft Teams");
  assert.equal(c.badge, "Microsoft Teams");
  assert.match(c.joinUrl ?? "", /^https:\/\/teams\.microsoft\.com\/meet\//);
  assert.equal(c.meetingId, "272 254 479 570 904");
  assert.equal(c.passcode, "xQ9k7pJ3");
  assert.equal(c.cleanBody, "");
  assert.deepEqual(c.chips, ["Completed"]);
});

test("zoom and meet detection from body links", () => {
  const zoom = classifyActivity({
    id: "z",
    type: "meeting",
    timestamp: 1,
    title: "Demo",
    body: "Join Zoom Meeting\nhttps://us02web.zoom.us/j/123456789?pwd=abc\nMeeting ID: 123 456 789\nPasscode: 424242\nAgenda: pricing walkthrough",
  });
  assert.equal(zoom.provider, "zoom");
  assert.equal(zoom.cleanBody, "Agenda: pricing walkthrough");
  const meet = classifyActivity({
    id: "g",
    type: "meeting",
    timestamp: 1,
    title: "Sync",
    body: "Join with Google Meet: https://meet.google.com/kpd-xqrv-hne",
    location: "https://meet.google.com/kpd-xqrv-hne",
  });
  assert.equal(meet.provider, "meet");
  assert.equal(meet.providerName, "Google Meet");
});

test("agenda survives boilerplate stripping", () => {
  const c = classifyActivity(meeting("m2", 2000, `Bring the LPR counts.\n${TEAMS_BODY}`));
  assert.equal(c.cleanBody, "Bring the LPR counts.");
  assert.equal(c.preview, "Bring the LPR counts.");
});

test("prep and meeting notes get subject titles", () => {
  const prep = classifyActivity({
    id: "n1",
    type: "note",
    timestamp: 1,
    title: "Note",
    body: "Prep: Spot Parking x RevPass | Weekly Checkin (Wed Dec 30, 2026, 11:00 AM)",
  });
  assert.equal(prep.badge, "Prep note");
  assert.match(prep.title, /^Spot Parking x RevPass/);
  const notes = classifyActivity({
    id: "n2",
    type: "note",
    timestamp: 1,
    title: "Note",
    body: "Meeting: Spot Parking x RevPass | Weekly Checkin\nDecided to pilot two lots.",
  });
  assert.equal(notes.badge, "Meeting notes");
  assert.equal(notes.preview, "Decided to pilot two lots.");
});

test("call direction/status/duration chips; task done state", () => {
  const call = classifyActivity({
    id: "c1",
    type: "call",
    timestamp: 1,
    title: "Call · OUTBOUND · COMPLETED · 24 min",
    body: "Quote by Friday",
    meta: "OUTBOUND · COMPLETED · 24 min",
  });
  assert.equal(call.badge, "Outbound call");
  assert.deepEqual(call.chips, ["Completed", "24 min"]);
  assert.equal(call.title, "Outbound call"); assert.equal(call.preview, "Quote by Friday");
  const task = classifyActivity({
    id: "t1",
    type: "task",
    timestamp: 1,
    title: "Send the firm quote",
    body: "",
    meta: "EMAIL · COMPLETED",
  });
  assert.equal(task.badge, "Email task");
  assert.equal(task.done, true);
});

test("future meetings keep their real date, never Today", () => {
  // Fri Jan 1, 2027, 2:07 PM MT — the RevPass screenshot moment.
  const now = new Date(2027, 0, 1, 14, 7).getTime();
  const at = (month: number, day: number) => new Date(2027, month, day, 11, 0).getTime();
  assert.equal(activityDayLabel(at(0, 1), now), "Today");
  assert.equal(activityDayLabel(at(0, 2), now), "Tomorrow");
  assert.equal(activityDayLabel(at(0, 6), now), "Jan 6, 2027");
  assert.equal(activityDayLabel(at(0, 13), now), "Jan 13, 2027");
  assert.equal(activityDayLabel(at(0, 27), now), "Jan 27, 2027");
  assert.equal(activityDayLabel(new Date(2026, 11, 30, 11).getTime(), now), "2d ago");
  assert.equal(activityDayLabel(new Date(2026, 11, 23, 11).getTime(), now), "Dec 23, 2026");
});

test("upcoming occurrences lead soonest-first; exact dupes fold; header is next", () => {
  const now = new Date(2027, 0, 1, 14, 7).getTime();
  const at = (month: number, day: number, year = 2027) => new Date(year, month, day, 11, 0).getTime();
  const future = (id: string, ts: number) => ({ ...meeting(id, ts), outcome: undefined });
  const groups = groupActivities(
    [
      future("jan27", at(0, 27)),
      future("jan6", at(0, 6)),
      future("jan6-dupe", at(0, 6)),
      future("jan13", at(0, 13)),
      future("jan20", at(0, 20)),
      meeting("dec30", at(11, 30, 2026)),
      meeting("dec23", at(11, 23, 2026)),
      { id: "n1", type: "note", timestamp: at(11, 31, 2026), title: "Note", body: "Budget approved" },
    ],
    now,
  );
  const series = groups[0];
  assert.equal(series.upcoming, true);
  // Header occurrence is the next one, not the furthest future.
  assert.equal(series.activity.id, "jan6");
  // Duplicate Jan 6 engagement folded; upcoming soonest-first, then past.
  assert.deepEqual(
    series.occurrences.map((o) => o.activity.id),
    ["jan6", "jan13", "jan20", "jan27", "dec30", "dec23"],
  );
  // No stale Completed chip on a future occurrence.
  assert.deepEqual(series.classified.chips, []);
  assert.equal(groups[1].upcoming, false);
});

test("recurring meetings fold to one row with occurrences; dupes fold", () => {
  const groups = groupActivities([
    meeting("m1", 4000),
    meeting("m2", 3000),
    meeting("m3", 2000),
    { id: "n1", type: "note", timestamp: 3500, title: "Note", body: "Budget approved" },
    { id: "n2", type: "note", timestamp: 3400, title: "Note", body: "Budget approved" },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].activity.id, "m1");
  assert.equal(groups[0].recurring, true);
  assert.equal(groups[0].occurrences.length, 3);
  assert.equal(groups[1].occurrences.length, 2);
});
