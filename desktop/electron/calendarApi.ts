import { timedFetch } from "./fetchTimeout.js";
/**
 * Google Calendar on the one signed-in Google account (never a second account).
 *
 * New sign-ins ask for `calendar.events` with the Gmail scopes, all at once. People who signed in
 * before (Gmail only, or Spaces' `calendar.readonly`) keep working: either scope turns on the read
 * features (Spaces timeline, the invite card's day view, the RSVP state on rows), and RSVP or
 * "Connect Calendar" asks for the `calendar.events` upgrade with incremental consent.
 */

/** Read-only, what Spaces asked for before invites. Still accepted for read features. */
export const CALENDAR_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
/** Read and RSVP. What new sign-ins and every upgrade ask for. */
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
/** The scope z8l requests for Calendar. */
export const CALENDAR_SCOPE = CALENDAR_EVENTS_SCOPE;

/** none: no Calendar. read: day view and RSVP state. events: also RSVP. */
export type CalendarAccess = "none" | "read" | "events";

export function calendarAccess(scopes: readonly string[] | null | undefined): CalendarAccess {
  if (scopes?.includes(CALENDAR_EVENTS_SCOPE) || scopes?.includes("https://www.googleapis.com/auth/calendar")) return "events";
  if (scopes?.includes(CALENDAR_READ_SCOPE)) return "read";
  return "none";
}

/** The scopes to ask Google for so RSVP works. Empty when the stored grant already covers it. */
export function calendarUpgradeScopes(scopes: readonly string[] | null | undefined): string[] {
  return calendarAccess(scopes) === "events" ? [] : [CALENDAR_EVENTS_SCOPE];
}

/** What z8l keeps from an event. Mirrors src/spaces/spaceTypes.ts CalendarEvent. */
export type CalendarEventRow = {
  id: string;
  /** iCalendar UID, the same as the invite email's .ics UID. Matches invites to events. */
  iCalUID?: string;
  /** The signed-in user's own answer. */
  responseStatus?: "accepted" | "declined" | "tentative" | "needsAction";
  /** "transparent" events (free) never conflict. */
  transparent?: boolean;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  attendees: string[];
  organizer?: string;
  meetLink?: string;
  location?: string;
  description?: string;
  status?: "confirmed" | "tentative" | "cancelled";
};

export type CalendarStatus = { granted: boolean; access: CalendarAccess };

/** Read features are on with either Calendar scope. */
export function calendarGranted(scopes: readonly string[] | null | undefined): boolean {
  return calendarAccess(scopes) !== "none";
}

/** How far a Space looks: a year back and two months ahead. */
export const CALENDAR_BACK_MS = 365 * 86_400_000;
export const CALENDAR_AHEAD_MS = 60 * 86_400_000;
export const CALENDAR_PAGE_SIZE = 250;
/** Hard stop so a huge calendar can never spin: 8 pages of 250. */
export const CALENDAR_MAX_PAGES = 8;

export function calendarEventsURL(args: { timeMin: string; timeMax: string; pageToken?: string }): string {
  const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  url.searchParams.set("timeMin", args.timeMin);
  url.searchParams.set("timeMax", args.timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", String(CALENDAR_PAGE_SIZE));
  url.searchParams.set(
    "fields",
    "nextPageToken,items(id,iCalUID,status,transparency,summary,description,location,hangoutLink,start,end,organizer(email),attendees(email,self,responseStatus))",
  );
  if (args.pageToken) url.searchParams.set("pageToken", args.pageToken);
  return url.toString();
}

type RawWhen = { dateTime?: string; date?: string };
type RawEvent = {
  id?: unknown;
  iCalUID?: unknown;
  transparency?: unknown;
  status?: unknown;
  summary?: unknown;
  description?: unknown;
  location?: unknown;
  hangoutLink?: unknown;
  start?: RawWhen;
  end?: RawWhen;
  organizer?: { email?: unknown };
  attendees?: { email?: unknown; self?: unknown; responseStatus?: unknown }[];
};

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function when(value: RawWhen | undefined): { iso: string; allDay: boolean } | null {
  if (!value) return null;
  if (value.dateTime && Number.isFinite(Date.parse(value.dateTime))) return { iso: new Date(value.dateTime).toISOString(), allDay: false };
  if (value.date && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
    const [y, m, d] = value.date.split("-").map(Number);
    return { iso: new Date(y, m - 1, d).toISOString(), allDay: true };
  }
  return null;
}

/** Drop HTML from an event description and keep it short. */
export function plainDescription(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function mapCalendarEvent(raw: unknown): CalendarEventRow | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as RawEvent;
  const id = str(event.id);
  const start = when(event.start);
  const end = when(event.end);
  if (!id || !start) return null;
  const status = str(event.status);
  const attendees = [
    ...new Set(
      (Array.isArray(event.attendees) ? event.attendees : [])
        .filter((a) => str(a?.responseStatus) !== "declined")
        .map((a) => str(a?.email).trim().toLowerCase())
        .filter((e) => e.includes("@") && !e.endsWith("resource.calendar.google.com")),
    ),
  ];
  const row: CalendarEventRow = {
    id,
    title: str(event.summary).trim() || "(No title)",
    start: start.iso,
    end: end?.iso ?? start.iso,
    attendees,
  };
  if (start.allDay) row.allDay = true;
  const organizer = str(event.organizer?.email).trim().toLowerCase();
  if (organizer) row.organizer = organizer;
  const meet = str(event.hangoutLink);
  if (/^https:\/\/meet\.google\.com\//.test(meet)) row.meetLink = meet;
  const location = str(event.location).trim();
  if (location) row.location = location.slice(0, 120);
  const description = plainDescription(str(event.description));
  if (description) row.description = description;
  if (status === "confirmed" || status === "tentative" || status === "cancelled") row.status = status;
  const uid = str(event.iCalUID).trim();
  if (uid) row.iCalUID = uid;
  const me = (Array.isArray(event.attendees) ? event.attendees : []).find((a) => a?.self === true);
  const answer = str(me?.responseStatus);
  if (answer === "accepted" || answer === "declined" || answer === "tentative" || answer === "needsAction") row.responseStatus = answer;
  if (str(event.transparency) === "transparent") row.transparent = true;
  return row;
}

export class CalendarScopeError extends Error {
  constructor() {
    super("Google Calendar access was removed. Grant it again in Settings › Account.");
    this.name = "CalendarScopeError";
  }
}

const SCOPE_REASONS = new Set(["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"]);

/** A 401, or a 403 that says the token lacks the Calendar scope. Other 403s (API disabled) are ordinary errors. */
export function calendarAuthFailure(status: number, body: string): CalendarScopeError | Error | null {
  if (status === 401) return new CalendarScopeError();
  if (status !== 403) return null;
  let reason = "";
  let message = "";
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown; status?: unknown; errors?: { reason?: unknown }[] } };
    message = typeof parsed.error?.message === "string" ? parsed.error.message : "";
    reason = typeof parsed.error?.errors?.[0]?.reason === "string" ? parsed.error.errors[0].reason : "";
    if (!reason && typeof parsed.error?.status === "string") reason = parsed.error.status;
  } catch {
    message = body.trim();
  }
  if (SCOPE_REASONS.has(reason) || /insufficient authentication scopes/i.test(message)) return new CalendarScopeError();
  return new Error(message || `Google Calendar returned ${status}`);
}

/** Every event in the window, a page at a time. A missing scope throws CalendarScopeError. */
export async function fetchCalendarEvents(
  token: string,
  window: { timeMin: string; timeMax: string },
  fetchImpl: typeof fetch = timedFetch as typeof fetch,
): Promise<CalendarEventRow[]> {
  const out: CalendarEventRow[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < CALENDAR_MAX_PAGES; page += 1) {
    const response = await fetchImpl(calendarEventsURL({ ...window, pageToken }), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const failure = calendarAuthFailure(response.status, await response.text());
      throw failure ?? new Error(`Google Calendar returned ${response.status}`);
    }
    const body = (await response.json()) as { items?: unknown[]; nextPageToken?: unknown };
    for (const item of body.items ?? []) {
      const row = mapCalendarEvent(item);
      if (row) out.push(row);
    }
    pageToken = typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : undefined;
    if (!pageToken) break;
  }
  return out;
}

export function calendarWindow(now: number): { timeMin: string; timeMax: string } {
  return { timeMin: new Date(now - CALENDAR_BACK_MS).toISOString(), timeMax: new Date(now + CALENDAR_AHEAD_MS).toISOString() };
}
