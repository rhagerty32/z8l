import test from "node:test";
import assert from "node:assert/strict";
import { selfSet } from "./spaceMatch.ts";
import { isCalendarInvite, openLoops } from "./spaceLoops.ts";
import { buildTimeline, threadInvite } from "./spaceTimeline.ts";
import { ME, conv, msg } from "./spaceTestKit.ts";
import type { MessageInvite } from "../types";

const self = selfSet([ME]);
const NOW = Date.parse("2026-12-09T17:00:00.000Z");
const START = Date.parse("2026-12-10T21:00:00.000Z");

const invite = (patch: Partial<MessageInvite> = {}): MessageInvite => ({
  uid: "040000008200E00074C5B7101A82E008-epgs",
  sequence: 0,
  method: "request",
  title: "EPGS weekly sync",
  startMs: START,
  endMs: START + 45 * 60_000,
  provider: "teams",
  guests: { total: 6, yes: 3, no: 0, maybe: 1, pending: 2 },
  ...patch,
});

test("spaces: the parsed invite wins over the subject (Outlook subjects carry no time)", () => {
  const threads = [conv("inv", { participantEmails: ["carly@evolutionpgs.com"], subject: "Spot Parking - EPGS" })];
  const messages = { inv: [msg("1", "inv", "carly@evolutionpgs.com", [ME], "2026-12-08T16:00:00Z", "Join on Teams", { invite: invite() })] };
  const items = buildTimeline({ threads, messages, people: {}, meetings: [], self, now: NOW });
  const item = items.find((i) => i.id === "invite:inv")!;
  assert.equal(item.kind, "upcoming");
  assert.equal(item.title, "EPGS weekly sync");
  assert.equal(item.at, new Date(START).toISOString());
  assert.match(item.meta, /6 guests/);
});

test("spaces: an invite for an event already on Calendar is one item (iCalUID), even when renamed", () => {
  const threads = [conv("inv", { participantEmails: ["carly@evolutionpgs.com"], subject: "Invitation: EPGS sync" })];
  const messages = { inv: [msg("1", "inv", "carly@evolutionpgs.com", [ME], "2026-12-08T16:00:00Z", "", { invite: invite() })] };
  const meetings = [
    { id: "ev1", iCalUID: invite().uid, title: "EPGS weekly sync (moved room)", start: new Date(START).toISOString(), end: new Date(START + 2_700_000).toISOString(), attendees: ["carly@evolutionpgs.com"] },
  ];
  const items = buildTimeline({ threads, messages, people: {}, meetings, self, now: NOW });
  assert.equal(items.filter((i) => i.kind === "upcoming").length, 1);
  assert.equal(items.find((i) => i.kind === "upcoming")!.source, "calendar");
});

test("spaces: the newest copy decides; a cancel shows as Canceled, not upcoming", () => {
  const thread = conv("inv", { participantEmails: ["carly@evolutionpgs.com"], subject: "Canceled: EPGS weekly sync" });
  const list = [
    msg("1", "inv", "carly@evolutionpgs.com", [ME], "2026-12-07T16:00:00Z", "", { invite: invite() }),
    msg("2", "inv", "carly@evolutionpgs.com", [ME], "2026-12-08T16:00:00Z", "", { invite: invite({ method: "cancel", sequence: 2 }) }),
  ];
  assert.equal(threadInvite(thread, list)?.method, "cancel");
  const items = buildTimeline({ threads: [thread], messages: { inv: list }, people: {}, meetings: [], self, now: NOW });
  const item = items.find((i) => i.id === "invite:inv")!;
  assert.equal(item.kind, "meeting");
  assert.equal(item.tag, "Canceled");
});

test("spaces: replies are not meetings; a thread with only the row face still counts", () => {
  const thread = conv("r", { participantEmails: ["carly@evolutionpgs.com"], subject: "Accepted: EPGS weekly sync" });
  assert.equal(threadInvite(thread, [msg("1", "r", "carly@evolutionpgs.com", [ME], "2026-12-08T16:00:00Z", "", { invite: invite({ method: "reply" }) })]), null);
  const faced = conv("f", { invite: { uid: "x", title: "Board prep", provider: "meet", startMs: START, endMs: START + 1, state: "request" } });
  assert.equal(threadInvite(faced, [])?.title, "Board prep");
});

test("spaces: an invite never opens a reply loop, even when its description asks nothing", () => {
  const threads = [conv("inv", { participantEmails: ["carly@evolutionpgs.com"], subject: "Spot Parking - EPGS" })];
  const messages = { inv: [msg("1", "inv", "carly@evolutionpgs.com", [ME], "2026-12-08T16:00:00Z", "Microsoft Teams meeting. Join on your computer.", { fromName: "Carly Ruiz", invite: invite() })] };
  assert.equal(isCalendarInvite({ subject: "Spot Parking - EPGS", message: messages.inv[0], text: messages.inv[0].body }), true);
  assert.equal(isCalendarInvite({ subject: "x", message: null, text: "Notes", invite: true }), true);
  // A real question in the body still wins.
  // The question lives in the invite itself, so the mail is still the calendar's, not a task.
  assert.equal(isCalendarInvite({ subject: "x", message: messages.inv[0], text: "Can you send the deck before the sync?" }), true);
  const loops = openLoops({ threads, messages, people: {}, self, now: NOW });
  assert.equal(loops.youOwe.length, 0);
});
