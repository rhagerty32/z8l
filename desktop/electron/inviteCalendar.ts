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

export type CalendarMatch = { id: string; responseStatus?: CalendarEventRow["responseStatus"]; status?: string };

/** The user's copy of an event by its iCalendar UID, or null when it is not on their calendar. */
export async function findEventByICalUID(token: string, uid: string, fetchImpl: typeof fetch = fetch): Promise<CalendarMatch | null> {
  const url = new URL(BASE);
  url.searchParams.set("iCalUID", uid);
  url.searchParams.set("showDeleted", "false");
  url.searchParams.set("maxResults", "5");
  url.searchParams.set("fields", "items(id,status,iCalUID,start,end,summary,attendees(email,self,responseStatus))");
  const response = await fetchImpl(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { items?: { id?: string; status?: string; attendees?: { self?: boolean; responseStatus?: string }[] }[] };
  const item = (body.items ?? []).find((entry) => entry.id && entry.status !== "cancelled") ?? (body.items ?? [])[0];
  if (!item?.id) return null;
  const me = (item.attendees ?? []).find((a) => a.self === true);
  const answer = me?.responseStatus;
  return {
    id: item.id,
    ...(answer === "accepted" || answer === "declined" || answer === "tentative" || answer === "needsAction" ? { responseStatus: answer } : {}),
    ...(item.status ? { status: item.status } : {}),
  };
}

/** PATCH body that changes only the user's own response (Calendar API `attendeesOmitted`). */
export function rsvpPatchBody(selfEmail: string, response: InviteRsvp): { attendeesOmitted: true; attendees: { email: string; responseStatus: InviteRsvp }[] } {
  return { attendeesOmitted: true, attendees: [{ email: selfEmail.trim().toLowerCase(), responseStatus: response }] };
}

/** Answer an invite on Google Calendar. Google tells the organizer, Outlook organizers included. */
export async function rsvpOnCalendar(
  token: string,
  eventId: string,
  selfEmail: string,
  response: InviteRsvp,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = new URL(`${BASE}/${encodeURIComponent(eventId)}`);
  url.searchParams.set("sendUpdates", "all");
  url.searchParams.set("fields", "id");
  const res = await fetchImpl(url.toString(), {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(rsvpPatchBody(selfEmail, response)),
  });
  if (!res.ok) throw await failure(res);
}
