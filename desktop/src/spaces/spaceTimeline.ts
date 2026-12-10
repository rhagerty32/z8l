import type { Conversation, Message, MessageInvite, Person } from "../types";
import { noteBesideInvite } from "../invites/inviteBody.ts";
import type { CalendarEvent } from "./spaceTypes";
import { domainOf, normalizeAddress } from "./spaceRules.ts";
import { displayName } from "./spacePeople.ts";

export type TimelineKind = "email" | "meeting" | "upcoming" | "note";

export type TimelineItem = {
  id: string;
  kind: TimelineKind;
  /** Read.ai or Gemini for notes; "invite" for a meeting read from an invite email; "calendar" from Calendar. */
  source: "mail" | "read.ai" | "gemini" | "invite" | "calendar";
  title: string;
  meta: string;
  snippet: string;
  at: string;
  /** Right-hand tag: "1 file", "45 min", "In 2 days", "Read.ai". */
  tag: string | null;
  conversationID?: string;
  eventID?: string;
  /** Present for a meeting, so the row can open the event instead of only the thread. */
  meeting?: {
    end: string | null;
    allDay?: boolean;
    location?: string;
    joinUrl?: string;
    attendees: string[];
    description?: string;
    canceled?: boolean;
  };
};

const READ_AI = /(^|\.)read\.ai$/;

export function recapSource(from: string, subject: string): "read.ai" | "gemini" | null {
  const email = normalizeAddress(from);
  if (READ_AI.test(domainOf(email))) return "read.ai";
  if (email === "gemini-notes@google.com" || /^notes by gemini\b/i.test(subject) || /^notes:\s/i.test(subject) && email.endsWith("@google.com")) return "gemini";
  return null;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * Google invite subjects: `Invitation: EPGS weekly sync @ Thu Dec 10, 2026 2pm - 2:45pm (MST) (ryan@x)`.
 * Returns the title and local start/end, or null when the subject is not an invite.
 */
export function parseInviteSubject(subject: string): { title: string; start: string; end: string | null } | null {
  const head = /^(?:updated invitation|invitation)(?: with note)?:\s*(.+?)\s*@\s*(.+)$/i.exec(subject.trim());
  if (!head) return null;
  const when = /(?:[a-z]{3},?\s+)?([a-z]{3})\w*\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(head[2]);
  if (!when) return null;
  const month = MONTHS[when[1].toLowerCase()];
  if (month === undefined) return null;
  const to24 = (h: number, ap: string | undefined, fallback?: string) => {
    const mer = (ap ?? fallback ?? "").toLowerCase();
    if (mer === "pm" && h < 12) return h + 12;
    if (mer === "am" && h === 12) return 0;
    return h;
  };
  const startH = to24(Number(when[4]), when[6], when[9]);
  const start = new Date(Number(when[3]), month, Number(when[2]), startH, Number(when[5] ?? 0));
  let end: Date | null = null;
  if (when[7]) end = new Date(Number(when[3]), month, Number(when[2]), to24(Number(when[7]), when[9], when[6]), Number(when[8] ?? 0));
  return { title: head[1], start: start.toISOString(), end: end ? end.toISOString() : null };
}

/**
 * The thread's parsed calendar invite (the .ics, read at sync): the newest request or cancel, not a
 * guest's reply. Falls back to the Google subject only for mail the invite scan has not reached.
 */
export function threadInvite(thread: Conversation, messages: Message[]): MessageInvite | null {
  let best: MessageInvite | null = null;
  for (const message of messages) {
    const invite = message.invite;
    if (!invite || invite.method === "reply") continue;
    if (!best || invite.sequence > best.sequence || (invite.sequence === best.sequence && (invite.dtstampMs ?? 0) >= (best.dtstampMs ?? 0))) best = invite;
  }
  if (best) return best;
  const face = thread.invite;
  if (face && face.state !== "reply") {
    return {
      uid: face.uid,
      sequence: 0,
      method: face.state === "canceled" ? "cancel" : "request",
      title: face.title,
      startMs: face.startMs,
      endMs: face.endMs,
      allDay: face.allDay,
      provider: face.provider,
    };
  }
  return null;
}

function countFiles(messages: Message[], conversation: Conversation): number {
  const real = messages.reduce((n, m) => n + m.attachments.filter((a) => !/\.ics$/i.test(a.filename) && a.mimeType !== "text/calendar").length, 0);
  return real || conversation.attachmentCount || 0;
}

function timeRange(start: string, end: string | null): string {
  const s = new Date(start);
  const opts: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  const a = s.toLocaleTimeString("en-US", opts);
  if (!end) return a;
  const b = new Date(end).toLocaleTimeString("en-US", opts);
  const [aT, aM] = a.split(" ");
  const [bT, bM] = b.split(" ");
  return aM === bM ? `${aT}–${bT} ${bM}` : `${a}–${b}`;
}

export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function firstJoin(text: string): string | undefined {
  const hit = text.match(/https:\/\/(?:teams\.microsoft\.com|meet\.google\.com|[\w.-]*zoom\.us|[\w.-]*webex\.com)\S*/i);
  return hit ? hit[0].replace(/[>,.)]+$/, "") : undefined;
}

/** "Microsoft Teams Meeting" is the product, not a place. A street or room name is. */
const VENUE_LABEL = /^(?:microsoft teams(?: meeting)?|google meet|zoom(?: meeting)?|webex(?: meeting)?|skype(?: meeting)?)$/i;

export function meetingPlace(location: string | undefined): string | undefined {
  const text = location?.replace(/\s+/g, " ").trim();
  if (!text || VENUE_LABEL.test(text) || /^https?:/i.test(text)) return undefined;
  return text;
}

/** Agenda someone wrote. The vendor's Teams, Meet, or Zoom card is not a note. */
function meetingNote(text: string, title: string): string | undefined {
  const note = noteBesideInvite(text, title)?.replace(/\n{3,}/g, "\n\n").trim();
  return note || undefined;
}

function firstNames(emails: string[], people: Record<string, Person>): string {
  return emails.map((e) => displayName(e, people).split(" ")[0]).join(", ");
}

/** "In 2 days", "Tomorrow", "In 3 h". */
export function untilLabel(iso: string, now: number): string {
  const ms = Date.parse(iso) - now;
  const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const days = Math.round((day(Date.parse(iso)) - day(now)) / 86_400_000);
  if (days >= 2) return `In ${days} days`;
  if (days === 1) return "Tomorrow";
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return ms < 3_600_000 ? `In ${Math.max(1, Math.round(ms / 60_000))} min` : `In ${hours} h`;
}

export function durationLabel(start: string, end: string | null): string | null {
  if (!end) return null;
  const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return minutes < 60 || minutes % 60 ? `${minutes} min` : `${minutes / 60} h`;
}

/** Time shown on the far right: clock time today, weekday this week, else a short date. */
export function itemTime(iso: string, now: number, kind: TimelineKind): string {
  const d = new Date(iso);
  const n = new Date(now);
  const sameDay = d.toDateString() === n.toDateString();
  if (sameDay) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (kind === "upcoming" && Date.parse(iso) - now < 7 * 86_400_000) return d.toLocaleDateString("en-US", { weekday: "short" });
  return shortDate(iso);
}

/**
 * One stream: mail, meetings (from Calendar, else from invite emails) and Read.ai / Gemini recaps.
 * Calendar events and invite emails for the same meeting collapse into the Calendar one.
 */
export function buildTimeline(args: {
  threads: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  meetings: CalendarEvent[];
  self: ReadonlySet<string>;
  now: number;
}): TimelineItem[] {
  const { people, now } = args;
  const items: TimelineItem[] = [];
  const meetingKeys = new Set<string>();
  // Calendar events by iCalUID: an invite email for an event already on the calendar is the same meeting.
  const meetingUIDs = new Set<string>();
  const keyOf = (title: string, iso: string) => `${title.trim().toLowerCase()}|${new Date(iso).toDateString()}`;
  for (const event of args.meetings) {
    meetingKeys.add(keyOf(event.title, event.start));
    if (event.iCalUID) meetingUIDs.add(event.iCalUID);
    const upcoming = Date.parse(event.start) > now;
    const guests = event.attendees.filter((e) => !args.self.has(e));
    const where = event.meetLink ? "Google Meet" : event.location || "";
    const raw = event.description ?? "";
    const note = meetingNote(raw, event.title);
    items.push({
      id: `event:${event.id}`,
      kind: upcoming ? "upcoming" : "meeting",
      source: "calendar",
      title: event.title,
      meta: upcoming
        ? [`${dayLabel(event.start)} · ${timeRange(event.start, event.end)}`, where, guests.length ? `${guests.length} guests` : ""].filter(Boolean).join(" · ")
        : [`${dayLabel(event.start)} · ${timeRange(event.start, null)}`, firstNames(guests.slice(0, 4), people)].filter(Boolean).join(" · "),
      snippet: (note ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
      at: event.start,
      tag: upcoming ? untilLabel(event.start, now) : durationLabel(event.start, event.end),
      eventID: event.id,
      meeting: {
        end: event.end,
        allDay: event.allDay,
        location: meetingPlace(event.location),
        joinUrl: event.meetLink || firstJoin(raw),
        attendees: guests,
        description: note,
        canceled: event.status === "cancelled",
      },
    });
  }
  for (const thread of args.threads) {
    const list = args.messages[thread.id] ?? [];
    const last = list.length ? list.reduce((a, b) => (Date.parse(b.sentAt) >= Date.parse(a.sentAt) ? b : a)) : null;
    const from = normalizeAddress(last?.from ?? thread.lastFrom ?? "");
    const subject = thread.localTitle || thread.subject;
    const recap = recapSource(from, subject);
    const real = threadInvite(thread, list);
    const fromSubject = real ? null : parseInviteSubject(thread.subject);
    const body = thread.preview ?? last?.body ?? "";
    const mailSnippet = body.replace(/\s+/g, " ").trim().slice(0, 160);
    if (real || fromSubject) {
      if (real && meetingUIDs.has(real.uid)) continue;
      const start = real ? new Date(real.startMs).toISOString() : fromSubject!.start;
      const end = real ? new Date(real.endMs).toISOString() : fromSubject!.end;
      const title = real?.title ?? fromSubject!.title;
      if (meetingKeys.has(keyOf(title, start))) continue;
      meetingKeys.add(keyOf(title, start));
      if (real) meetingUIDs.add(real.uid);
      const canceled = real?.method === "cancel" || real?.status === "cancelled";
      const upcoming = !canceled && Date.parse(start) > now;
      const guests = (last?.recipientEmails ?? thread.participantEmails).map(normalizeAddress).filter((e) => !args.self.has(e));
      const guestCount = real?.guests?.total || guests.length || 1;
      const when = real?.allDay ? `${dayLabel(start)} · All day` : `${dayLabel(start)} · ${timeRange(start, end)}`;
      const note = meetingNote(body, title);
      items.push({
        id: `invite:${thread.id}`,
        kind: upcoming ? "upcoming" : "meeting",
        source: "invite",
        title,
        meta: [when, canceled ? "Canceled" : upcoming ? `${guestCount} guests` : firstNames(guests.slice(0, 4), people), "from the invite email"].filter(Boolean).join(" · "),
        snippet: (note ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
        at: start,
        tag: canceled ? "Canceled" : upcoming ? untilLabel(start, now) : durationLabel(start, end),
        conversationID: thread.id,
        meeting: {
          end,
          allDay: real?.allDay,
          location: meetingPlace(real?.location),
          joinUrl: real?.joinUrl || firstJoin(body),
          attendees: guests,
          description: note,
          canceled,
        },
      });
      continue;
    }
    if (recap) {
      items.push({
        id: `note:${thread.id}`,
        kind: "note",
        source: recap,
        title: recap === "read.ai" ? subject.replace(/^(read\.ai )?(recap|meeting report)( for)?:?\s*/i, "Recap · ") : subject.replace(/^notes:\s*/i, "Notes by Gemini · "),
        meta: recap === "read.ai" ? "Read.ai" : "Gemini in Meet",
        snippet: mailSnippet,
        at: thread.lastMessageAt,
        tag: recap === "read.ai" ? "Read.ai" : "Gemini",
        conversationID: thread.id,
      });
      continue;
    }
    const files = countFiles(list, thread);
    const toNames = (last?.recipientEmails ?? []).map(normalizeAddress).map((e) => (args.self.has(e) ? "you" : displayName(e, people, list)));
    const fromName = args.self.has(from) ? "You" : displayName(from, people, list);
    items.push({
      id: `mail:${thread.id}`,
      kind: "email",
      source: "mail",
      title: subject || "(no subject)",
      meta: toNames.length ? `${fromName} to ${toNames.slice(0, 3).join(", ")}` : fromName,
      snippet: mailSnippet,
      at: thread.lastMessageAt,
      tag: files ? `${files} ${files === 1 ? "file" : "files"}` : null,
      conversationID: thread.id,
    });
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return items;
}

export type TimelineGroup = { key: string; label: string; hint: string; items: TimelineItem[] };

/** Upcoming first (soonest first), then Today, then one group per day, newest first. */
export function groupTimeline(items: TimelineItem[], now: number, calendarOn: boolean): TimelineGroup[] {
  const today = new Date(now).toDateString();
  const upcoming = items.filter((i) => Date.parse(i.at) > now && (i.kind === "upcoming")).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rest = items.filter((i) => !upcoming.includes(i));
  const groups: TimelineGroup[] = [];
  if (upcoming.length) groups.push({ key: "upcoming", label: "Upcoming", hint: calendarOn ? "From Google Calendar" : "From the invite email", items: upcoming });
  const byDay = new Map<string, TimelineItem[]>();
  for (const item of rest) {
    const key = new Date(item.at).toDateString();
    byDay.set(key, [...(byDay.get(key) ?? []), item]);
  }
  for (const [key, list] of byDay) {
    const isToday = key === today;
    groups.push({
      key,
      label: isToday ? "Today" : dayLabel(list[0].at),
      hint: isToday ? new Date(now).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "",
      items: list,
    });
  }
  return groups;
}

/** Rail "Jump to": this week, last week, then the current month's name for the rest of it, then earlier. */
export function jumpBuckets(items: TimelineItem[], now: number): { label: string; count: number }[] {
  const n = new Date(now);
  const startOfWeek = new Date(n.getFullYear(), n.getMonth(), n.getDate() - n.getDay()).getTime();
  const lastWeek = startOfWeek - 7 * 86_400_000;
  const monthStart = new Date(n.getFullYear(), n.getMonth(), 1).getTime();
  const prevMonthStart = new Date(n.getFullYear(), n.getMonth() - 1, 1).getTime();
  let a = 0, b = 0, c = 0, d = 0;
  for (const item of items) {
    const t = Date.parse(item.at);
    if (t >= startOfWeek) a += 1;
    else if (t >= lastWeek) b += 1;
    else if (t >= Math.min(monthStart, lastWeek) || t >= prevMonthStart) c += 1;
    else d += 1;
  }
  const monthName = new Date(prevMonthStart).toLocaleDateString("en-US", { month: "long" });
  return [
    { label: "This week", count: a },
    { label: "Last week", count: b },
    { label: monthName, count: c },
    { label: "Earlier", count: d },
  ];
}
