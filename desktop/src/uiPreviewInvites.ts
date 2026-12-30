/**
 * Calendar invite fixtures for UI preview only (`?invites=meet|teams|zoom|list`, `?cal=none|read|events`).
 * Mirrors Brynn's invite mockups (C1 Meet conflict, C2 Teams going, C3 Zoom without Calendar).
 * `invitesPreview()` is false in a normal build, so the one dynamic import of this file is dropped.
 */
import type { Bootstrap } from "./desktopApi.ts";
import type { InviteDayFixture } from "./invites/inviteAccess.ts";
import type { Attachment, Conversation, ConversationInvite, Message, MessageInvite, Person, PersonColor } from "./types.ts";

const ME = "ryan.hagerty@gmail.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The next `weekday` (0 = Sunday) at `hour`:`minute` local; today if that time is still ahead. */
function nextAt(weekday: number, hour: number, minute = 0): number {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  let add = (weekday - d.getDay() + 7) % 7;
  if (add === 0 && d.getTime() <= Date.now() + HOUR) add = 7;
  d.setDate(d.getDate() + add);
  return d.getTime();
}

function ago(days: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function person(name: string, email: string, color: PersonColor): Person {
  const parts = name.split(/\s+/);
  return { name, email, initials: (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase(), color };
}

function ics(name = "invite.ics"): Attachment {
  return { id: `ics-${name}-${Math.random().toString(36).slice(2, 7)}`, filename: name, byteCount: 2310, kind: "file", mimeType: "text/calendar" };
}

/** Upcoming invite times, worked out once per load so every screen agrees. */
export function previewInviteTimes() {
  const meet = nextAt(new Date().getHours() < 13 ? new Date().getDay() : (new Date().getDay() + 1) % 7, 14);
  return {
    meet,
    teams: nextAt(1, 9),
    teamsBefore: nextAt(1, 8, 30),
    zoom: nextAt(5, 10),
    webex: nextAt(2, 13),
    canceled: nextAt(2, 13),
  };
}

export const PREVIEW_UIDS = {
  meet: "kpdxqrvhne-fees-follow-up@google.com",
  teams: "040000008200E00074C5B7101A82E00800000000-doubletree",
  zoom: "zoom-84213307715@zoom.us",
  webex: "webex-hilton-signage@webex.com",
  canceled: "webex-coi-walkthrough@webex.com",
};

export function invitesPreviewDays(): Record<string, InviteDayFixture> {
  const t = previewInviteTimes();
  const day = (ms: number) => {
    const d = new Date(ms);
    d.setMinutes(0, 0, 0);
    return d.getTime();
  };
  const meetDay = day(t.meet) - 2 * HOUR;
  const teamsDay = day(t.teams) - 2 * HOUR;
  const zoomDay = day(t.zoom) - 2 * HOUR;
  const webexDay = day(t.webex) - 2 * HOUR;
  return {
    [PREVIEW_UIDS.meet]: {
      windowStartMs: meetDay,
      windowEndMs: meetDay + 4 * HOUR,
      blocks: [
        { id: "lunch", title: "Lunch", startMs: meetDay, endMs: meetDay + 45 * MIN },
        { id: "self", title: "Fees & Revenue Share · follow-up", startMs: t.meet, endMs: t.meet + 45 * MIN, self: true },
        { id: "epgs", title: "EPGS weekly sync", startMs: t.meet + 30 * MIN, endMs: t.meet + 75 * MIN, conflict: true },
      ],
    },
    [PREVIEW_UIDS.teams]: {
      windowStartMs: teamsDay,
      windowEndMs: teamsDay + 4 * HOUR,
      blocks: [
        { id: "gym", title: "Gym", startMs: teamsDay, endMs: teamsDay + HOUR },
        { id: "self", title: "DoubleTree Nashville install check-in", startMs: t.teams, endMs: t.teams + 30 * MIN, self: true },
        { id: "standup", title: "Spot standup", startMs: t.teams + HOUR, endMs: t.teams + 90 * MIN },
      ],
    },
    [PREVIEW_UIDS.zoom]: {
      windowStartMs: zoomDay,
      windowEndMs: zoomDay + 4 * HOUR,
      blocks: [
        { id: "standup", title: "Standup", startMs: zoomDay + HOUR, endMs: zoomDay + 90 * MIN },
        { id: "self", title: "ParkEngage integration review", startMs: t.zoom, endMs: t.zoom + 30 * MIN, self: true },
        { id: "ops", title: "Ops review", startMs: t.zoom + HOUR, endMs: t.zoom + 105 * MIN },
      ],
    },
    [PREVIEW_UIDS.webex]: {
      windowStartMs: webexDay,
      windowEndMs: webexDay + 4 * HOUR,
      blocks: [
        { id: "lunch", title: "Lunch", startMs: webexDay + 30 * MIN, endMs: webexDay + 75 * MIN },
        { id: "self", title: "Hilton Nashville signage review", startMs: t.webex, endMs: t.webex + 30 * MIN, self: true },
      ],
    },
  };
}

type Thread = {
  id: string;
  subject: string;
  from: Person;
  at: string;
  body: string;
  unread?: boolean;
  count?: number;
  /** Recipient lanes, for the header Cc badge / recipients popover shots. */
  to?: string[];
  cc?: string[];
  invites?: MessageInvite[];
  face?: ConversationInvite;
  files?: Attachment[];
};

/** A mailbox shaped like the C1/C2 frames. `mode` picks which thread opens and the RSVP state. */
export function invitesPreviewSnapshot(mode: string): Bootstrap {
  const t = previewInviteTimes();
  const people: Record<string, Person> = {};
  const p = (name: string, email: string, color: PersonColor) => (people[email] = person(name, email, color));
  const me = p("Ryan Hagerty", ME, "green");
  const carly = p("Carly Ruiz", "carly@evolutionpgs.com", "green");
  const ashley = p("Ashley Moore", "ashley@evolutionpgs.com", "purple");
  const lorenzo = p("Lorenzo Vitale", "lorenzo@hilton.com", "orange");
  const dana = p("Dana Price", "dana@parkengage.com", "purple");
  const joshua = p("Joshua Lee", "joshua@tradewindsresort.com", "blue");
  const jenna = p("Jenna Kessler", "jenna@hartwellins.com", "pink");
  const brooke = p("Brooke Hagerty", "brooke@thewellnourishedmama.com", "green");
  const readai = p("Read.ai", "executiveassistant@e.read.ai", "blue");
  const vercel = p("Vercel", "notifications@vercel.com", "cyan");
  const reid = p("Reid", "reid@spotparking.com", "orange");
  const andersons = p("Andersons", "andersons.home@gmail.com", "green");
  const stripe = p("Stripe", "notifications@stripe.com", "purple");
  const priya = p("Priya Raman", "priya@hiltonnashville.com", "blue");
  for (const email of ["ashley@evolutionpgs.com", "joshua@parkrevpass.com", "lorenzo@evolutionpgs.com", "dana@parkrevpass.com", "nina@parkengage.com"]) {
    if (!people[email]) p(email.split("@")[0].replace(/^./, (c) => c.toUpperCase()), email, "blue");
  }
  void me;

  const guests = (total: number, yes: number, maybe: number, pending: number) => ({ total, yes, no: 0, maybe, pending });
  const meet: MessageInvite = {
    uid: PREVIEW_UIDS.meet,
    sequence: 0,
    method: "request",
    title: "Fees & Revenue Share · follow-up",
    startMs: t.meet,
    endMs: t.meet + 45 * MIN,
    tzid: "America/Denver",
    rrule: `FREQ=WEEKLY;BYDAY=${["SU", "MO", "TU", "WE", "TH", "FR", "SA"][new Date(t.meet).getDay()]}`,
    provider: "meet",
    joinUrl: "https://meet.google.com/kpd-xqrv-hne",
    organizer: "carly@evolutionpgs.com",
    organizerName: "Carly Ruiz",
    selfPartstat: "needsAction",
    guests: guests(6, 3, 0, 2),
  };
  const teamsBefore: MessageInvite = {
    uid: PREVIEW_UIDS.teams,
    sequence: 0,
    method: "request",
    title: "DoubleTree Nashville install check-in",
    startMs: t.teamsBefore,
    endMs: t.teamsBefore + 30 * MIN,
    tzid: "America/Denver",
    rrule: "FREQ=WEEKLY;BYDAY=MO",
    provider: "teams",
    joinUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_NjQ4ZTI1YzEtY2Q3Ni00@thread.v2/0",
    organizer: "lorenzo@hilton.com",
    organizerName: "Lorenzo Vitale",
    selfPartstat: "accepted",
    guests: guests(6, 5, 1, 0),
  };
  const teamsGoing = mode === "teams";
  const teams: MessageInvite = { ...teamsBefore, sequence: 1, startMs: t.teams, endMs: t.teams + 30 * MIN, selfPartstat: teamsGoing ? "accepted" : "needsAction" };
  const zoom: MessageInvite = {
    uid: PREVIEW_UIDS.zoom,
    sequence: 0,
    method: "request",
    title: "ParkEngage integration review",
    startMs: t.zoom,
    endMs: t.zoom + 30 * MIN,
    tzid: "America/Denver",
    provider: "zoom",
    joinUrl: "https://parkengage.zoom.us/j/84213307715",
    organizer: "dana@parkengage.com",
    organizerName: "Dana Price",
    selfPartstat: mode === "zoom" ? "needsAction" : "accepted",
    guests: guests(5, 4, 0, 1),
  };
  const canceled: MessageInvite = {
    uid: PREVIEW_UIDS.canceled,
    sequence: 2,
    method: "cancel",
    title: "Insurance COI walkthrough",
    startMs: t.canceled,
    endMs: t.canceled + 30 * MIN,
    provider: "webex",
    joinUrl: "https://hartwellins.webex.com/meet/jkessler",
    organizer: "jenna@hartwellins.com",
    organizerName: "Jenna Kessler",
    status: "cancelled",
    guests: guests(3, 2, 0, 1),
  };
  const webex: MessageInvite = {
    uid: PREVIEW_UIDS.webex,
    sequence: 0,
    method: "request",
    title: "Hilton Nashville signage review",
    startMs: t.webex,
    endMs: t.webex + 30 * MIN,
    provider: "webex",
    joinUrl: "https://hiltonnashville.webex.com/meet/priya",
    organizer: "priya@hiltonnashville.com",
    organizerName: "Priya Raman",
    selfPartstat: "needsAction",
    guests: guests(4, 2, 0, 2),
  };
  const face = (invite: MessageInvite, state: ConversationInvite["state"], rsvp?: ConversationInvite["rsvp"]): ConversationInvite => ({
    uid: invite.uid,
    title: invite.title,
    provider: invite.provider,
    startMs: invite.startMs,
    endMs: invite.endMs,
    state,
    ...(rsvp ? { rsvp } : {}),
  });

  const threads: Thread[] = [
    {
      id: "inv-meet",
      subject: "Invitation: Fees & Revenue Share · follow-up",
      from: carly,
      at: ago(0, 9, 12),
      unread: mode !== "meet",
      body: "Hi all, following up on last week's call. Agenda: the v4 revenue-share model, the signed fee schedule, and DoubleTree install dates. Same Meet link every Thursday.",
      invites: [meet],
      // Ryan is only Ccd here: badge by Carlys name, popover says so.
      to: [ashley.email, lorenzo.email],
      cc: [ME, dana.email],
      face: face(meet, "request"),
      files: [ics()],
    },
    { id: "inv-ashley", subject: "Signed portal fee schedule", from: ashley, at: ago(0, 8, 47), unread: true, count: 3, body: "Signed copy attached. Countersign when you get a sec.", to: [ME], cc: [lorenzo.email] },
    {
      id: "inv-teams",
      subject: teamsGoing ? "Invitation: DoubleTree Nashville install check-in" : "Updated invitation: DoubleTree Nashville check-in",
      from: lorenzo,
      at: ago(0, 8, 5),
      count: 2,
      body: "Weekly check-in until the Nashville install is live. Same Teams link each Monday; the agenda lives in the invite.",
      invites: [teamsBefore, teams],
      face: { ...(teamsGoing ? face(teams, "updated", "accepted") : face(teams, "updated")), prevStartMs: teamsBefore.startMs },
      files: [ics()],
    },
    {
      id: "inv-zoom",
      subject: "Invitation: ParkEngage integration review",
      from: dana,
      at: ago(1, 15, 18),
      body: "Sending the invite for our integration review. We'll walk through the ParkEngage webhook mapping and the pilot timeline.",
      invites: [zoom],
      face: face(zoom, "request", mode === "zoom" ? undefined : "accepted"),
      files: [ics()],
    },
    { id: "inv-joshua", subject: "Tradewinds rollout notes", from: joshua, at: ago(1, 11, 2), count: 4, body: "Notes from the rollout call are below." },
    {
      id: "inv-canceled",
      subject: "Canceled: Insurance COI walkthrough",
      from: jenna,
      at: ago(2, 10, 0),
      count: 2,
      body: "Canceling this one, we have the COI already. Thanks!",
      invites: [canceled],
      face: face(canceled, "canceled"),
      files: [ics()],
    },
    { id: "inv-brooke", subject: "Photos from Thanksgiving", from: brooke, at: ago(3, 18, 30), count: 5, body: "Finally got these off my phone." },
    {
      id: "inv-webex",
      subject: "Invitation: Hilton Nashville signage review",
      from: priya,
      at: ago(4, 12, 0),
      body: "Let's review the signage proofs before print.",
      invites: [webex],
      face: face(webex, "request"),
      files: [ics()],
    },
    { id: "inv-readai", subject: "Recap: Fees & Revenue Share call", from: readai, at: ago(6, 16, 0), body: "Here is your meeting recap." },
    { id: "inv-vercel", subject: "Deployment ready: z8l-web", from: vercel, at: ago(6, 13, 0), body: "Your deployment is ready." },
    { id: "inv-reid", subject: "Calendar invite parsing notes", from: reid, at: ago(7, 15, 0), count: 2, body: "Outlook sends the .ics inline with no filename." },
    { id: "inv-andersons", subject: "December utilities split", from: andersons, at: ago(8, 9, 0), count: 3, body: "Bills for December are in." },
    { id: "inv-stripe", subject: "Your November payout is on the way", from: stripe, at: ago(9, 7, 0), body: "Your payout is on the way." },
  ];

  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  for (const thread of threads) {
    const count = Math.max(thread.count ?? 1, thread.invites?.length ?? 1);
    const list: Message[] = [];
    for (let i = 0; i < count; i += 1) {
      const last = i === count - 1;
      const invite = thread.invites ? thread.invites[Math.min(i, thread.invites.length - 1)] : undefined;
      const withInvite = Boolean(invite && (thread.invites!.length > 1 || last));
      const sentAt = new Date(Date.parse(thread.at) - (count - 1 - i) * DAY).toISOString();
      list.push({
        id: `${thread.id}-m${i + 1}`,
        conversationID: thread.id,
        from: thread.from.email,
        fromName: thread.from.name,
        sentAt,
        body: last ? thread.body : "Earlier note in this thread.",
        recipientEmails: [...(thread.to ?? [ME]), ...(thread.cc ?? [])],
        ...(thread.to ? { toEmails: thread.to } : {}),
        ...(thread.cc ? { ccEmails: thread.cc } : {}),
        attachments: withInvite && thread.files ? thread.files.map((f) => ({ ...f, id: `${f.id}-${i}` })) : [],
        gmailMessageID: `g-${thread.id}-${i + 1}`,
        ...(withInvite ? { invite } : {}),
      } as Message);
    }
    messages[thread.id] = list;
    conversations.push({
      id: thread.id,
      accountID: ME,
      mailbox: "inbox",
      inboxTab: "primary",
      subject: thread.subject,
      participantEmails: [...new Set([thread.from.email, ME, ...(thread.to ?? []), ...(thread.cc ?? [])])],
      lastMessageAt: thread.at,
      unread: thread.unread ?? false,
      localTitle: null,
      pinnedAt: null,
      gmailThreadID: `t-${thread.id}`,
      preview: thread.body.slice(0, 140),
      messageCount: count,
      attachmentCount: 0,
      lastFrom: thread.from.email,
      ...(thread.face ? { invite: thread.face } : {}),
    });
  }
  return {
    uiPreview: true,
    oauthConfigured: true,
    scheduleConfigured: false,
    electron: true,
    google: { email: ME, displayName: "Ryan Hagerty" },
    signingIn: false,
    authError: null,
    syncFraction: 1,
    syncLabel: "",
    firstSync: false,
    accountUnread: null,
    labelCounts: null,
    account: { email: ME, displayName: "Ryan Hagerty", color: "green" },
    people,
    conversations,
    messages,
    gmailLabels: [],
    seq: 1,
  } as Bootstrap;
}

/** Which thread each mode opens. */
export function invitesPreviewOpen(mode: string): string | null {
  if (mode === "meet") return "inv-meet";
  if (mode === "teams") return "inv-teams";
  if (mode === "zoom") return "inv-zoom";
  if (mode === "webex") return "inv-webex";
  if (mode === "canceled") return "inv-canceled";
  return null;
}

/**
 * Spaces fixtures (`?spaces=threads&invites=spaces`): the EPGS invite threads get parsed invites,
 * so Spaces › Threads shows the same chips as the inbox.
 */
export function stampSpacesInvites(snapshot: Bootstrap): void {
  const t = previewInviteTimes();
  const stamp = (id: string, invite: MessageInvite, rsvp?: ConversationInvite["rsvp"]) => {
    const conversation = snapshot.conversations.find((c) => c.id === id);
    const list = snapshot.messages[id];
    if (!conversation || !list?.length) return;
    list[list.length - 1] = { ...list[list.length - 1], invite };
    conversation.invite = {
      uid: invite.uid,
      title: invite.title,
      provider: invite.provider,
      startMs: invite.startMs,
      endMs: invite.endMs,
      state: invite.method === "cancel" ? "canceled" : invite.sequence > 0 ? "updated" : "request",
      ...(rsvp ? { rsvp } : {}),
    };
  };
  stamp("ep-invite", {
    uid: PREVIEW_UIDS.meet,
    sequence: 0,
    method: "request",
    title: "EPGS weekly sync",
    startMs: t.meet,
    endMs: t.meet + 45 * MIN,
    provider: "meet",
    joinUrl: "https://meet.google.com/kpd-xqrv-hne",
    organizer: "carly@evolutionpgs.com",
    organizerName: "Carly Ruiz",
  });
  stamp(
    "ep-pastmeet",
    {
      uid: "ep-past@google.com",
      sequence: 0,
      method: "request",
      title: "Fees & Revenue Share",
      startMs: Date.parse(ago(5, 11)),
      endMs: Date.parse(ago(5, 11)) + 45 * MIN,
      provider: "meet",
      joinUrl: "https://meet.google.com/abc-defg-hij",
    },
    "accepted",
  );
  stamp(
    "ep-walk",
    {
      uid: PREVIEW_UIDS.teams,
      sequence: 1,
      method: "request",
      title: "DoubleTree Nashville install walkthrough",
      startMs: t.teams,
      endMs: t.teams + 30 * MIN,
      provider: "teams",
      joinUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x@thread.v2/0",
    },
    "accepted",
  );
}
