/**
 * Google Calendar calls for the invite card: the user's own events around the invite (day view and
 * conflicts), their current answer for an event (matched by iCalUID), and RSVP.
 */
import { calendarAuthFailure, mapCalendarEvent, type CalendarEventRow } from "./calendarApi.js";
import type { InviteRsvp } from "./types.js";

const BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** The day view shows two hours either side of the invite: a four-hour window. */
export const DAY_VIEW_PAD_MS = 2 * 60 * 60 * 1000;

export type DayViewBlock = {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  /** The invite itself on the user's calendar (same iCalUID). Drawn as "This invite". */
  self?: boolean;
  /** Overlaps the invite. Busy events only (not declined, not free). */
  conflict?: boolean;
  allDay?: boolean;
};

export type DayView = {
  windowStartMs: number;
  windowEndMs: number;
  blocks: DayViewBlock[];
};

/** Hour-aligned window around the invite: from 2 h before its start (rounded down) for 4 h, at most 8 h. */
export function dayViewWindow(startMs: number, endMs: number): { startMs: number; endMs: number } {
  const hour = 3_600_000;
  const from = Math.floor((startMs - DAY_VIEW_PAD_MS) / hour) * hour;
  // Four hours (12 PM–4 PM for a 2 PM invite); longer invites keep an hour after their end.
  const span = Math.max(4 * hour, Math.ceil((endMs + hour - from) / hour) * hour);
  return { startMs: from, endMs: from + Math.min(span, 8 * hour) };
}

/**
 * Blocks in the window: events the user has not declined, marked as conflicts when they overlap the
 * invite and are busy. The invite's own event (same iCalUID) is never a conflict.
 */
export function buildDayView(events: readonly CalendarEventRow[], invite: { uid: string; startMs: number; endMs: number }): DayView {
  const win = dayViewWindow(invite.startMs, invite.endMs);
  const blocks: DayViewBlock[] = [];
  for (const event of events) {
    if (event.status === "cancelled" || event.responseStatus === "declined") continue;
    const startMs = Date.parse(event.start);
    const endMs = Date.parse(event.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= win.startMs || startMs >= win.endMs) continue;
    if (event.allDay) continue;
    const self = Boolean(event.iCalUID && event.iCalUID === invite.uid);
    const overlaps = startMs < invite.endMs && endMs > invite.startMs;
    blocks.push({
      id: event.id,
      title: event.title,
      startMs,
      endMs,
      ...(self ? { self: true } : {}),
      ...(!self && overlaps && !event.transparent ? { conflict: true } : {}),
    });
  }
  blocks.sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
  return { windowStartMs: win.startMs, windowEndMs: win.endMs, blocks };
}

async function failure(response: Response): Promise<Error> {
  return calendarAuthFailure(response.status, await response.text()) ?? new Error(`Google Calendar returned ${response.status}`);
}

/** Events in [timeMin, timeMax) on the primary calendar, single instances. One page is enough for 4 hours. */
export async function fetchWindowEvents(token: string, window: { startMs: number; endMs: number }, fetchImpl: typeof fetch = fetch): Promise<CalendarEventRow[]> {
  const url = new URL(BASE);
  url.searchParams.set("timeMin", new Date(window.startMs).toISOString());
  url.searchParams.set("timeMax", new Date(window.endMs).toISOString());
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", "50");
  url.searchParams.set(
    "fields",
    "items(id,iCalUID,status,transparency,summary,start,end,attendees(email,self,responseStatus))",
  );
  const response = await fetchImpl(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { items?: unknown[] };
  return (body.items ?? []).map(mapCalendarEvent).filter((row): row is CalendarEventRow => Boolean(row));
}

export type CalendarMatch = {
  id: string;
  responseStatus?: CalendarEventRow["responseStatus"];
  status?: string;
  /** Email on the matched event's `self` attendee entry — may be an alias, not the account email. */
  selfEmail?: string;
  recurringEventId?: string;
  originalStartTime?: string;
};

export type CalendarLookupOptions = {
  /** Normalized RECURRENCE-ID (`20261217T210000Z` or all-day `20261217`): answer this occurrence only. */
  recurrenceId?: string;
  /** The occurrence's actual start (it may have moved from its RECURRENCE-ID). */
  startMs?: number;
};

type CalendarItem = {
  id?: string;
  status?: string;
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string; date?: string };
  start?: { dateTime?: string; date?: string };
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
};

function eventTimeMs(value: { dateTime?: string; date?: string } | undefined): number | null {
  if (value?.dateTime) {
    const ms = Date.parse(value.dateTime);
    return Number.isFinite(ms) ? ms : null;
  }
  if (value?.date) {
    const ms = Date.parse(`${value.date}T00:00:00Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** Normalized RECURRENCE-ID to epoch ms (UTC), or null when it is not in a form we wrote. */
export function recurrenceIdMs(recurrenceId: string): number | null {
  const allDay = /^(\d{4})(\d{2})(\d{2})$/.exec(recurrenceId);
  if (allDay) return Date.UTC(Number(allDay[1]), Number(allDay[2]) - 1, Number(allDay[3]));
  const timed = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(recurrenceId);
  if (timed) return Date.UTC(Number(timed[1]), Number(timed[2]) - 1, Number(timed[3]), Number(timed[4]), Number(timed[5]), Number(timed[6]));
  return null;
}

function selfAttendee(item: CalendarItem) {
  return (item.attendees ?? []).find((a) => a.self === true);
}

function toMatch(item: CalendarItem): CalendarMatch {
  const me = selfAttendee(item);
  const answer = me?.responseStatus;
  const originalMs = eventTimeMs(item.originalStartTime);
  return {
    id: item.id!,
    ...(answer === "accepted" || answer === "declined" || answer === "tentative" || answer === "needsAction" ? { responseStatus: answer } : {}),
    ...(item.status ? { status: item.status } : {}),
    ...(me?.email ? { selfEmail: me.email.trim().toLowerCase() } : {}),
    ...(item.recurringEventId ? { recurringEventId: item.recurringEventId } : {}),
    ...(originalMs !== null ? { originalStartTime: new Date(originalMs).toISOString() } : {}),
  };
}

/**
 * The user's copy of an event by its iCalendar UID, or null when it is not on their calendar.
 * Hidden invitations are included (Google does not auto-add every invite), and among duplicate
 * copies the one where the user is actually an attendee (`self`) wins — another copy may carry no
 * answer for them at all. With a RECURRENCE-ID, only that occurrence matches: never the series.
 */
export async function findEventByICalUID(
  token: string,
  uid: string,
  fetchImpl: typeof fetch = fetch,
  options: CalendarLookupOptions = {},
): Promise<CalendarMatch | null> {
  const recurrenceId = options.recurrenceId?.trim() || "";
  const recurrenceMs = recurrenceId ? recurrenceIdMs(recurrenceId) : null;
  const url = new URL(BASE);
  url.searchParams.set("iCalUID", uid);
  url.searchParams.set("showDeleted", "false");
  url.searchParams.set("showHiddenInvitations", "true");
  if (recurrenceId) {
    url.searchParams.set("singleEvents", "true");
    const center = options.startMs !== undefined && Number.isFinite(options.startMs) ? options.startMs : recurrenceMs;
    if (center !== null && center !== undefined) {
      // The actual start is known from the invite; without it, allow a moved occurrence a month.
      const pad = options.startMs !== undefined && Number.isFinite(options.startMs) ? 2 * 86_400_000 : 31 * 86_400_000;
      url.searchParams.set("timeMin", new Date(center - pad).toISOString());
      url.searchParams.set("timeMax", new Date(center + pad).toISOString());
    }
    url.searchParams.set("maxResults", "250");
  } else {
    url.searchParams.set("maxResults", "10");
  }
  url.searchParams.set(
    "fields",
    "items(id,status,iCalUID,recurringEventId,originalStartTime,start,end,summary,attendees(email,self,responseStatus))",
  );
  const response = await fetchImpl(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { items?: CalendarItem[] };
  let items = (body.items ?? []).filter((entry) => entry.id);
  if (recurrenceId) {
    items = items.filter((entry) => {
      const originalMs = eventTimeMs(entry.originalStartTime);
      if (recurrenceMs !== null && originalMs !== null) return originalMs === recurrenceMs;
      const startMs = eventTimeMs(entry.start);
      return startMs !== null && (startMs === recurrenceMs || startMs === options.startMs);
    });
    if (!items.length) return null;
  }
  const live = items.filter((entry) => entry.status !== "cancelled");
  const pool = live.length ? live : items;
  const item = pool.find((entry) => selfAttendee(entry)) ?? pool[0];
  return item?.id ? toMatch(item) : null;
}

/** PATCH body that changes only the user's own answer (Calendar API `attendeesOmitted`). */
export function rsvpPatchBody(selfEmail: string, response: InviteRsvp): { attendeesOmitted: true; attendees: { email: string; responseStatus: InviteRsvp }[] } {
  return { attendeesOmitted: true, attendees: [{ email: selfEmail.trim().toLowerCase(), responseStatus: response }] };
}

function answerApplied(body: unknown, selfEmail: string, response: InviteRsvp): boolean {
  const attendees = (body as { attendees?: { email?: string; self?: boolean; responseStatus?: string }[] } | null)?.attendees ?? [];
  const email = selfEmail.trim().toLowerCase();
  return attendees.some((a) => (a.self === true || a.email?.trim().toLowerCase() === email) && a.responseStatus === response);
}

/**
 * Answer an invite on Google Calendar. Google tells the organizer, Outlook organizers included.
 * The result is verified: a PATCH naming an email that is not an attendee can return 200 without
 * changing anything, and that must surface as an error instead of a saved-looking "Going".
 */
export async function rsvpOnCalendar(
  token: string,
  eventId: string,
  selfEmail: string,
  response: InviteRsvp,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = new URL(`${BASE}/${encodeURIComponent(eventId)}`);
  url.searchParams.set("sendUpdates", "all");
  url.searchParams.set("fields", "id,attendees(email,self,responseStatus)");
  const res = await fetchImpl(url.toString(), {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(rsvpPatchBody(selfEmail, response)),
  });
  if (!res.ok) throw await failure(res);
  const patched = await res.json().catch(() => null);
  if (answerApplied(patched, selfEmail, response)) return;
  // The PATCH response may omit attendees; one read-back decides whether the answer landed.
  const readUrl = new URL(`${BASE}/${encodeURIComponent(eventId)}`);
  readUrl.searchParams.set("fields", "id,attendees(email,self,responseStatus)");
  const read = await fetchImpl(readUrl.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (read.ok && answerApplied(await read.json().catch(() => null), selfEmail, response)) return;
  throw new Error("Google Calendar didn't save your reply. Try again.");
}
